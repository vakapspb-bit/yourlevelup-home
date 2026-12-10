const endpoint = 'https://pedagog-feedback.va-kap-spb.chatgpt.site/api/responses';
const directEndpoint = new URL('/submit', new URL(endpoint, location.href));
const kinds = {
  review: { title: 'Отзыв о сайте', label: 'Что стоит улучшить или добавить?' },
  question: { title: 'Вопрос о сайте', label: 'Напишите ваш вопрос' },
  error: { title: 'Сообщение об ошибке', label: 'Опишите, что произошло' },
};

const initialized = new WeakSet();

function answer(data, name) {
  return String(data.get(name) ?? '').trim();
}

function readResponse(form, kind) {
  const data = new FormData(form);
  if (kind === 'rating') {
    const rating = answer(data, 'rating');
    return /^[1-5]$/.test(rating) ? { kind, rating: Number(rating) } : null;
  }

  const message = answer(data, 'message');
  if (kind === 'review') {
    const usefulness = answer(data, 'usefulness');
    const used = data.getAll('used');
    return message || usefulness || used.length ? { kind, usefulness, used, message } : null;
  }
  if (!message) return null;
  if (kind === 'question') return { kind, topic: answer(data, 'question_topic'), message };
  return { kind, type: answer(data, 'error_type'), page: answer(data, 'page'), message };
}

function prepareOptionalReply(draft, recipient, id, response) {
  const subject = 'Педагог · ' + kinds[response.kind].title + ' · просьба ответить';
  const lines = [
    'Здравствуйте! Прошу ответить на моё обращение к проекту «Педагог».',
    'Номер обращения: ' + id,
  ];
  const answers = [
    response.usefulness && 'Оценка полезности: ' + response.usefulness,
    response.used?.length && 'Полезные разделы: ' + response.used.join(', '),
    response.topic && 'Тема: ' + response.topic,
    response.type && 'Тип ошибки: ' + response.type,
    response.page && 'Страница: ' + response.page,
    response.message,
  ].filter(Boolean);
  const body = lines.concat(answers).join('\r\n\r\n');
  const base = 'mailto:' + recipient + '?subject=' + encodeURIComponent(subject) + '&body=';
  const url = base + encodeURIComponent(body);
  const copy = draft.querySelector('[data-feedback-draft-text]');
  const copyStatus = draft.querySelector('[data-feedback-copy-status]');

  draft.querySelector('[data-feedback-draft-email]').textContent = recipient;
  draft.querySelector('[data-feedback-open-mail]').href = url.length <= 3500
    ? url
    : base + encodeURIComponent(lines.join('\r\n\r\n'));
  copy.value = 'Тема: ' + subject + '\n\n' + body;
  draft.hidden = false;
  draft.querySelector('[data-feedback-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copy.value);
      copyStatus.textContent = 'Текст скопирован.';
    } catch {
      copy.focus();
      copy.select();
      copyStatus.textContent = 'Текст выделен. Скопируйте его.';
    }
  });
}

function initializeFeedback() {
  for (const section of document.querySelectorAll('[data-project-feedback]')) {
    const form = section.querySelector('[data-feedback-form]');
    if (!form || initialized.has(form)) continue;
    initialized.add(form);

    const submit = form.querySelector('button[type="submit"]');
    const draft = section.querySelector('[data-feedback-draft]');
    const direct = form.querySelector('[data-feedback-direct]');
    const status = form.querySelector('[data-feedback-status]');
    const quick = form.dataset.feedbackForm === 'quick';
    const currentKind = () => quick ? 'rating' : form.querySelector('input[name="kind"]:checked')?.value ?? 'review';
    let pending = false;
    let saved = false;
    let lastPayload;
    let id;

    const showStatus = message => {
      status.hidden = false;
      status.textContent = message;
    };

    function update() {
      if (pending || saved) return;
      if (quick) {
        submit.hidden = !form.querySelector('input[name="rating"]:checked');
        return;
      }
      const kind = currentKind();
      for (const branch of form.querySelectorAll('[data-feedback-branch]')) {
        branch.hidden = branch.dataset.feedbackBranch !== kind;
        if (branch.matches('fieldset')) branch.disabled = branch.hidden;
        else for (const field of branch.querySelectorAll('input, select')) field.disabled = branch.hidden;
      }
      form.elements.message.required = kind !== 'review';
      form.elements.message.setCustomValidity('');
      form.querySelector('[data-feedback-message-label]').textContent = kinds[kind].label;
      submit.disabled = false;
    }

    form.addEventListener('change', update);
    form.addEventListener('input', () => {
      form.elements.message?.setCustomValidity('');
      if (!pending && !saved && !direct.hidden) {
        direct.hidden = true;
        status.hidden = true;
      }
    });
    direct.addEventListener('click', () => {
      if (pending || saved || !id) return;
      const request = document.createElement('form');
      request.method = 'post';
      request.action = directEndpoint;
      request.target = '_blank';
      request.rel = 'noopener';
      const data = document.createElement('input');
      data.type = 'hidden';
      data.name = 'response';
      data.value = JSON.stringify({ ...JSON.parse(lastPayload), id });
      request.append(data);
      document.body.append(request);
      request.submit();
      request.remove();
    });
    update();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (pending || saved) return;

      const kind = currentKind();
      const response = readResponse(form, kind);
      if (!response) {
        const message = form.elements.message;
        if (message) {
          message.setCustomValidity(kind === 'review'
            ? 'Поставьте оценку, выберите полезный раздел или напишите комментарий.'
            : 'Напишите текст обращения.');
          message.reportValidity();
        }
        return;
      }

      const serialized = JSON.stringify(response);
      if (serialized !== lastPayload) {
        lastPayload = serialized;
        id = crypto.randomUUID();
      }
      const activeInputs = Array.from(form.querySelectorAll('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'));
      pending = true;
      submit.disabled = true;
      direct.hidden = true;
      activeInputs.forEach(input => { input.disabled = true; });
      form.setAttribute('aria-busy', 'true');
      showStatus('Отправляем…');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ ...response, id }),
          signal: controller.signal,
        });
        if (!res.ok || (await res.json()).id !== id) throw new Error('Response was not confirmed');
      } catch {
        showStatus('Подтверждение не пришло. Можно повторить отправку в отдельной вкладке.');
        direct.hidden = false;
        activeInputs.forEach(input => { input.disabled = false; });
        submit.disabled = false;
        pending = false;
        update();
        return;
      } finally {
        clearTimeout(timeout);
        pending = false;
        form.removeAttribute('aria-busy');
      }

      saved = true;
      submit.hidden = true;
      showStatus(quick ? 'Спасибо! Оценка сохранена.' : 'Спасибо! Обращение сохранено.');
      if (draft) prepareOptionalReply(draft, section.dataset.feedbackEmail, id, response);
    });
  }
}

document.addEventListener('nav', initializeFeedback);
initializeFeedback();
