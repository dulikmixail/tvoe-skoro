import pg from 'pg';

export function runtimeRoleConfiguration(databaseUrl, password, administrator = 'soon') {
  let url;
  let database;
  let administratorPassword;
  try {
    url = new URL(databaseUrl);
    database = url.pathname.slice(1);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['soon', 'soon_test'].includes(database) ||
      !administrator ||
      administrator === 'soon_app' ||
      decodeURIComponent(url.username) !== administrator ||
      !['', '?sslmode=verify-full', '?sslmode=require'].includes(url.search) ||
      url.hash
    )
      throw new Error();
    administratorPassword = decodeURIComponent(url.password);
    if (url.search) url.searchParams.set('sslmode', 'verify-full');
  } catch {
    throw new Error('Runtime role setup requires the project migration administrator.');
  }
  if (!/^[0-9a-f]{64}$/.test(password ?? ''))
    throw new Error(
      'APP_DATABASE_PASSWORD must contain 32 random bytes as 64 hexadecimal characters.',
    );
  if (password === administratorPassword)
    throw new Error('APP_DATABASE_PASSWORD must differ from the migration administrator password.');
  return { database, password, administrator, databaseUrl: url.href };
}

/** Runs after migrations as the schema owner; existing data and ownership stay intact. */
export async function configureRuntimeRole(configuration) {
  const pool = new pg.Pool({
    connectionString: configuration.databaseUrl,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
  });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(726301912)');
    const identity = (
      await client.query('SELECT current_database() AS database, current_user AS role')
    ).rows[0];
    if (
      identity.database !== configuration.database ||
      identity.role !== configuration.administrator
    )
      throw new Error('Unexpected migration database identity.');
    const role = (
      await client.query(
        `SELECT oid, rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls AS elevated
         FROM pg_roles WHERE rolname = 'soon_app'`,
      )
    ).rows[0];
    if (role) {
      if (role.elevated) throw new Error('Refusing a runtime role with elevated attributes.');
      const unsafe = await client.query(
        `SELECT EXISTS (SELECT 1 FROM pg_class WHERE relowner = $1)
          OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner = $1)
          OR EXISTS (SELECT 1 FROM pg_proc WHERE proowner = $1)
          OR EXISTS (SELECT 1 FROM pg_database WHERE datdba = $1)
          OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = $1) AS unsafe`,
        [role.oid],
      );
      if (unsafe.rows[0].unsafe)
        throw new Error('Refusing a runtime role with object ownership or role memberships.');
    } else await client.query('CREATE ROLE soon_app');
    // Passwords are SQL literals produced by PostgreSQL, never shell-expanded or logged.
    const literal = (
      await client.query("SELECT format('%L', $1::text) AS value", [configuration.password])
    ).rows[0].value;
    // Managed CREATEROLE administrators cannot specify superuser attributes.
    await client.query('ALTER ROLE soon_app WITH LOGIN NOINHERIT CONNECTION LIMIT 20');
    await client.query(`ALTER ROLE soon_app PASSWORD ${literal}`);
    await client.query(`REVOKE ALL ON DATABASE ${configuration.database} FROM PUBLIC`);
    await client.query(`REVOKE ALL ON DATABASE ${configuration.database} FROM soon_app`);
    await client.query(`GRANT CONNECT ON DATABASE ${configuration.database} TO soon_app`);
    await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await client.query('REVOKE ALL ON SCHEMA public FROM soon_app');
    await client.query('GRANT USAGE ON SCHEMA public TO soon_app');
    await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM soon_app');
    await client.query(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO soon_app',
    );
    await client.query('REVOKE ALL ON TABLE schema_migrations FROM soon_app');
    await client.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO soon_app');
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client?.release();
    await pool.end();
  }
}
