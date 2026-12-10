const endpoint = 'https://pedagog-feedback.va-kap-spb.chatgpt.site/api/responses';
const directEndpoint = new URL('/submit', new URL(endpoint, location.href));
const usefulnessValues = ['1 — совсем не помог', '2', '3', '4', '5 — полностью помог'];
const initialized = new WeakSet();

function readResponse(form, quick) {
  const data = new FormData(form);
  const rating = Number(data.get('rating'));
  const validRating = Number.isInteger(rating) && rating >= 1 && rating <= 5;
  if (quick) return validRating ? { kind: 'rating', rating } : null;

  const message = String(data.get('message') ?? '').trim();
  if (!message && !validRating) return null;
  return { kind: 'review', usefulness: validRating ? usefulnessValues[rating - 1] : '', message };
}

function initializeFeedback() {
  for (const form of document.querySelectorAll('[data-project-feedback] [data-feedback-form]')) {
    if (initialized.has(form)) continue;
    initialized.add(form);

    const submit = form.querySelector('button[type="submit"]');
    const direct = form.querySelector('[data-feedback-direct]');
    const status = form.querySelector('[data-feedback-status]');
    const message = form.elements.message;
    const quick = form.dataset.feedbackForm === 'quick';
    let pending = false;
    let saved = false;
    let lastPayload;
    let id;

    function showStatus(text) {
      status.hidden = false;
      status.textContent = text;
    }

    function update() {
      if (pending || saved) return;
      if (quick) submit.hidden = !form.querySelector('input[name="rating"]:checked');
      submit.disabled = false;
    }

    form.addEventListener('input', () => {
      message?.setCustomValidity('');
      if (!pending && !saved) {
        direct.hidden = true;
        status.hidden = true;
        update();
      }
    });
    update();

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

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (pending || saved) return;

      const response = readResponse(form, quick);
      if (!response) {
        if (message) {
          message.setCustomValidity('Выберите оценку или напишите сообщение.');
          message.reportValidity();
        }
        return;
      }

      const serialized = JSON.stringify(response);
      if (serialized !== lastPayload) {
        lastPayload = serialized;
        id = crypto.randomUUID();
      }
      const controls = Array.from(form.querySelectorAll('input:not(:disabled), textarea:not(:disabled)'));
      pending = true;
      submit.disabled = true;
      direct.hidden = true;
      controls.forEach(input => { input.disabled = true; });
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
        controls.forEach(input => { input.disabled = false; });
        submit.disabled = false;
        return;
      } finally {
        clearTimeout(timeout);
        pending = false;
        form.removeAttribute('aria-busy');
      }

      saved = true;
      submit.hidden = true;
      showStatus(quick ? 'Спасибо! Оценка сохранена.' : 'Спасибо! Ответ сохранён.');
    });
  }
}

document.addEventListener('nav', initializeFeedback);
initializeFeedback();
