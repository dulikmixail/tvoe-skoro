(() => {
  'use strict';

  // Fictional saved snapshots. No network, browser storage or application routes.
  const coffeeQuestion = {
    id: 'walk_coffee_stop',
    context:
      'На прогулке человек предлагает зайти за кофе: «На минутку». Считаем всю остановку, от паузы в ходьбе до продолжения прогулки.',
    text: 'Сколько минут, по твоему пониманию, продлится эта остановка?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  };
  const takeawayQuestion = {
    ...coffeeQuestion,
    context:
      'Вы гуляете в прохладный день. Человек предлагает взять кофе с собой: «На минутку». Считаем время от входа в кафе до выхода с кофе, без остановки за столиком.',
  };
  const situations = {
    coffee: {
      questionSetVersion: 'walk-ru-v1',
      theme: 'Собираемся гулять',
      question: coffeeQuestion,
      caption: 'Остановка во время прогулки',
    },
    takeaway: {
      questionSetVersion: 'walk-ru-v1',
      theme: 'Собираемся гулять',
      question: takeawayQuestion,
      caption: 'Другой контекст',
    },
  };
  const records = [
    {
      id: 'coffee-sep',
      questionSetVersion: 'walk-ru-v1',
      question: { ...coffeeQuestion },
      answer: { minMinutes: 10, maxMinutes: 20 },
      completedAt: '2026-09-27T15:30:00Z',
    },
    {
      id: 'takeaway-oct',
      questionSetVersion: 'walk-ru-v1',
      question: { ...takeawayQuestion },
      answer: { minMinutes: 2, maxMinutes: 5 },
      completedAt: '2026-10-02T12:00:00Z',
    },
    {
      id: 'coffee-zero',
      questionSetVersion: 'walk-ru-v1',
      question: { ...coffeeQuestion },
      answer: { minMinutes: 0, maxMinutes: 0 },
      completedAt: '2026-09-18T09:00:00Z',
    },
    {
      id: 'coffee-oct',
      questionSetVersion: 'walk-ru-v1',
      question: { ...coffeeQuestion },
      answer: { minMinutes: 5, maxMinutes: 15 },
      completedAt: '2026-10-05T11:00:00Z',
    },
  ];
  const main = document.getElementById('main-content');
  const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  let view = 'dictionary';
  let state = 'many';
  let situationId = 'coffee';
  let sourceId = 'coffee-oct';
  let dictionaryReturnId = 'history-coffee';

  function element(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function button(text, className, action, id) {
    const result = element('button', className, text);
    result.type = 'button';
    if (id) result.id = id;
    result.addEventListener('click', action);
    return result;
  }

  function heading(text, className = '') {
    const result = element('h1', className, text);
    result.tabIndex = -1;
    return result;
  }

  function phrase(question) {
    return question.context.match(/«[^»]+»/u)?.[0] ?? question.text;
  }

  function range(answer) {
    return answer.minMinutes === answer.maxMinutes
      ? `${answer.minMinutes} мин`
      : `${answer.minMinutes}–${answer.maxMinutes} мин`;
  }

  function completedDate(record, className) {
    const time = element(
      'time',
      className,
      `Раунд завершён ${dateFormatter.format(new Date(record.completedAt))}`,
    );
    time.dateTime = record.completedAt;
    return time;
  }

  function matchesSituation(record, situation) {
    const keys = ['id', 'context', 'text', 'minMinutes', 'maxMinutes', 'step'];
    return (
      record.questionSetVersion === situation.questionSetVersion &&
      keys.every((key) => record.question[key] === situation.question[key])
    );
  }

  function matchingRecords() {
    return records
      .filter((record) => matchesSituation(record, situations[situationId]))
      .sort(newestFirst);
  }

  function newestFirst(a, b) {
    const completed = new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime();
    return completed || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }

  function focusElement(selector, scrollToTop = false) {
    const target = main.querySelector(selector);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (scrollToTop) window.scrollTo({ top: 0, behavior: 'instant' });
    else target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  function showDictionary(returnFocus = false) {
    view = 'dictionary';
    render();
    if (returnFocus && state !== 'unavailable') focusElement('#' + dictionaryReturnId);
    else focusElement('h1', true);
  }

  function showHistory(id) {
    situationId = id;
    dictionaryReturnId = 'history-' + id;
    view = 'history';
    render();
    focusElement('h1', true);
  }

  function openSource(record) {
    sourceId = record.id;
    view = 'source';
    render();
    focusElement('h1', true);
  }

  function returnToHistory() {
    view = 'history';
    render();
    focusElement('#source-' + sourceId);
  }

  function answerBlock(answer) {
    const block = element('div', 'answer-block');
    block.append(element('span', 'answer-label', 'Мой диапазон'));
    block.append(element('strong', 'history-range', range(answer)));
    return block;
  }

  function scale(record) {
    const { question, answer } = record;
    const wrapper = element('div', 'range-scale');
    wrapper.setAttribute('aria-hidden', 'true');
    const track = element('div', 'range-track');
    const exact = answer.minMinutes === answer.maxMinutes;
    track.dataset.scaleMax = String(question.maxMinutes);
    track.dataset.min = String(answer.minMinutes);
    track.dataset.max = String(answer.maxMinutes);
    track.dataset.kind = exact ? 'point' : 'range';
    const mark = element('span', exact ? 'range-point' : 'range-fill');
    mark.style.left = `${(answer.minMinutes / question.maxMinutes) * 100}%`;
    if (!exact)
      mark.style.width = `${((answer.maxMinutes - answer.minMinutes) / question.maxMinutes) * 100}%`;
    track.append(mark);
    const ticks = element('div', 'range-ticks');
    for (let index = 0; index <= 4; index++) {
      ticks.append(element('span', '', String((question.maxMinutes * index) / 4)));
    }
    wrapper.append(track, ticks);
    return wrapper;
  }

  function contextSheet(situation) {
    const sheet = element('section', 'context-sheet');
    sheet.setAttribute('aria-label', 'Сохранённая ситуация и вопрос');
    sheet.append(element('p', 'theme-badge', situation.theme));
    sheet.append(element('h2', 'section-label', 'Сохранённая ситуация'));
    sheet.append(element('p', 'saved-context', situation.question.context));
    sheet.append(element('p', 'saved-question', situation.question.text));
    sheet.append(
      element(
        'p',
        'context-note',
        'Здесь собраны ответы только для этой ситуации. Другие контексты остаются отдельно.',
      ),
    );
    return sheet;
  }

  function dictionaryView() {
    const intro = element('header', 'page-intro');
    intro.append(element('p', 'eyebrow', 'ТВОИ ФРАЗЫ И ОЩУЩЕНИЯ ВРЕМЕНИ'));
    const title = heading('Мой словарик ');
    title.append(element('span', 'highlight', 'времени'));
    intro.append(title);
    intro.append(
      element(
        'p',
        'lead',
        'Одни и те же слова могут звучать в разных ситуациях. В каждой карточке — свой сохранённый контекст.',
      ),
    );
    main.append(intro);
    const count = element('p', 'dictionary-count', 'Показано карточек: 2');
    main.append(count);
    const grid = element('div', 'dictionary-demo-grid');
    for (const [id, situation] of Object.entries(situations)) {
      const latest = records
        .filter((record) => matchesSituation(record, situation))
        .sort(newestFirst)[0];
      const card = element('article', 'dictionary-demo-card');
      card.dataset.situation = id;
      card.append(element('p', 'card-caption', situation.caption));
      card.append(element('p', 'card-theme', situation.theme));
      card.append(element('h2', 'card-phrase', phrase(situation.question)));
      card.append(element('p', 'card-context', situation.question.context));
      card.append(element('p', 'card-question', situation.question.text));
      card.append(answerBlock(latest.answer));
      card.append(completedDate(latest, 'card-date'));
      card.append(
        button(
          'Мои ответы раньше',
          'button primary history-open',
          () => showHistory(id),
          'history-' + id,
        ),
      );
      grid.append(card);
    }
    main.append(grid);
    main.append(
      element(
        'p',
        'collection-note',
        'В историю попадают только ответы, которые ты сам решил сохранить. Похожая фраза не объединяет разные ситуации.',
      ),
    );
  }

  function historyRecord(record) {
    const card = element('li', 'history-record');
    card.dataset.record = record.id;
    card.append(completedDate(record, 'history-date'));
    card.append(answerBlock(record.answer));
    card.append(scale(record));
    const source = element('a', 'source-link', 'Открыть личную запись');
    source.id = 'source-' + record.id;
    source.href = '#demo-record-' + record.id;
    source.addEventListener('click', (event) => {
      event.preventDefault();
      openSource(record);
    });
    card.append(source);
    return card;
  }

  function feedback(title, description, modifier, retry = false) {
    const block = element('section', 'feedback ' + modifier);
    block.append(element('h2', '', title));
    block.append(element('p', '', description));
    if (modifier === 'loading-feedback') block.setAttribute('role', 'status');
    if (modifier === 'error-feedback') block.setAttribute('role', 'alert');
    if (retry)
      block.append(
        button('Повторить загрузку', 'button secondary retry-button', () => {
          state = 'many';
          updateStateControls();
          render();
          focusElement('.history-count');
        }),
      );
    return block;
  }

  function historyView() {
    const situation = situations[situationId];
    main.append(button('← К словарику', 'back-button', () => showDictionary(true), 'history-back'));
    const intro = element('header', 'page-intro history-intro');
    intro.append(element('p', 'eyebrow', 'МОИ ОТВЕТЫ В ЭТОЙ СИТУАЦИИ'));
    intro.append(heading(phrase(situation.question), 'history-title'));
    intro.append(
      element(
        'p',
        'lead',
        'Та же ситуация, ответы из разных раундов. Каждый — отдельно, вместе со своей датой.',
      ),
    );
    main.append(intro);
    const layout = element('div', 'history-layout');
    layout.append(contextSheet(situation));
    const timeline = element('section', 'history-timeline');
    timeline.setAttribute('aria-label', 'Собственные сохранённые ответы по датам');
    const selected =
      state === 'many'
        ? matchingRecords()
        : state === 'single'
          ? matchingRecords().slice(0, 1)
          : [];
    if (state !== 'loading' && state !== 'error') {
      const count = element('p', 'history-count', `Показано ответов: ${selected.length}`);
      count.tabIndex = -1;
      count.setAttribute('role', 'status');
      count.setAttribute('aria-atomic', 'true');
      timeline.append(count);
    }
    if (selected.length) {
      timeline.append(element('h2', 'timeline-title', 'От свежего раунда к более ранним'));
      timeline.append(
        element(
          'p',
          'scale-caption',
          `Одна шкала для всех ответов: 0–${situation.question.maxMinutes} мин`,
        ),
      );
      const list = element('ol', 'history-list');
      selected.forEach((record) => list.append(historyRecord(record)));
      timeline.append(list);
      if (selected.length === 1)
        timeline.append(
          element(
            'p',
            'single-note',
            'Показан один сохранённый ответ. Другие появятся здесь, если ты захочешь сохранить их в следующих раундах.',
          ),
        );
    } else if (state === 'loading') {
      timeline.append(
        feedback(
          'Открываем историю…',
          'Ждём список сохранённых ответов. Если загрузка не заканчивается, можно попробовать ещё раз.',
          'loading-feedback',
          true,
        ),
      );
    } else if (state === 'error') {
      timeline.append(
        feedback(
          'Не удалось открыть историю',
          'Не удалось загрузить ответы. Проверь подключение и попробуй ещё раз.',
          'error-feedback',
          true,
        ),
      );
    } else {
      timeline.append(
        feedback(
          'Нет доступных записей',
          'Для этой ситуации сейчас нет доступных сохранённых ответов.',
          'empty-feedback',
        ),
      );
    }
    layout.append(timeline);
    main.append(layout);
  }

  function sourceView() {
    const record = matchingRecords().find((entry) => entry.id === sourceId);
    main.append(button('← К истории ситуации', 'back-button', returnToHistory, 'source-back'));
    const intro = element('header', 'page-intro');
    intro.append(element('p', 'eyebrow', 'ДЕМОНСТРАЦИОННАЯ ЛИЧНАЯ ЗАПИСЬ'));
    intro.append(heading('Твой сохранённый ответ'));
    intro.append(completedDate(record, 'source-date'));
    main.append(intro);
    const sheet = element('article', 'source-sheet');
    sheet.append(element('p', 'theme-badge', situations[situationId].theme));
    sheet.append(element('h2', 'source-phrase', phrase(record.question)));
    sheet.append(element('p', 'saved-context', record.question.context));
    sheet.append(element('p', 'saved-question', record.question.text));
    sheet.append(answerBlock(record.answer));
    sheet.append(scale(record));
    sheet.append(
      element(
        'p',
        'source-note',
        'В макете показан выбранный собственный ответ из личной записи. Ответов другого участника здесь нет.',
      ),
    );
    main.append(sheet);
  }

  function unavailableView() {
    if (view !== 'dictionary')
      main.append(button('← К словарику', 'back-button', () => showDictionary(), 'history-back'));
    const intro = element('header', 'page-intro');
    intro.append(element('p', 'eyebrow', 'ЛИЧНАЯ ИСТОРИЯ'));
    intro.append(heading('История недоступна'));
    main.append(intro);
    main.append(
      feedback(
        'Личные ответы скрыты',
        'Доступ к сохранённым ответам не подтверждён. Пока история, ситуации и диапазоны не показываются.',
        'unavailable-feedback',
      ),
    );
  }

  function render() {
    main.replaceChildren();
    main.dataset.view = view;
    main.dataset.state = state;
    if (state === 'unavailable') unavailableView();
    else if (view === 'dictionary') dictionaryView();
    else if (view === 'source') sourceView();
    else historyView();
  }

  function updateStateControls() {
    document.querySelectorAll('input[name="mockup-state"]').forEach((input) => {
      input.checked = input.value === state;
    });
  }

  document.querySelectorAll('input[name="mockup-state"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state = input.value;
      view = 'history';
      render();
    });
  });
  document.querySelector('.wordmark').addEventListener('click', (event) => {
    event.preventDefault();
    showDictionary();
  });
  document.querySelector('.skip-link').addEventListener('click', (event) => {
    event.preventDefault();
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: 'start', behavior: 'instant' });
  });
  render();
})();
