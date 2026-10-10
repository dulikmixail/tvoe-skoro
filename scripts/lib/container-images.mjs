// Official multi-architecture indexes, verified to include linux/amd64 and arm64.
export const postgresImage =
  'postgres:17-alpine@sha256:f02121de6f74d30d8a94cd1d9584125e2178d7e6c377d8130112d4e52d867995';
export const caddyImage =
  'caddy:2-alpine@sha256:6aeddd44c3078b0f9a35206472a11420648a79c184603ef95957d0a20044cb2b';

export function isPostgresImage(image) {
  return /^postgres:17(?:\.\d+)?-alpine(?:\d+\.\d+)?(?:@sha256:[0-9a-f]{64})?$/.test(image);
}
