const endpoint = 'https://pedagog-feedback.va-kap-spb.chatgpt.site/api/responses';
const directEndpoint = new URL('/submit', new URL(endpoint, location.href));
const usefulnessValues = ['1 — совсем не помог', '2', '3', '4', '5 — полностью помог'];
const initialized = new WeakSet();
const requestTimeout = 8000;

function readResponse(form, quick) {
  const data = new FormData(form);
  const rating = Number(data.get('rating'));
  const validRating = Number.isInteger(rating) && rating >= 1 && rating <= 5;
  if (quick) return validRating ? { kind: 'rating', rating } : null;

  const message = String(data.get('message') ?? '').trim();
  if (!message && !validRating) return null;
  return { kind: 'review', usefulness: validRating ? usefulnessValues[rating - 1] : '', message };
}

function sendViaForm(body, id) {
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.name = `feedback-${id}`;
    frame.hidden = true;

    const request = document.createElement('form');
    request.method = 'post';
    request.action = directEndpoint.href;
    request.target = frame.name;
    request.hidden = true;
    for (const [name, value] of Object.entries({ response: body, responseMode: 'embed' })) {
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = name;
      field.value = value;
      request.append(field);
    }

    function finish(confirmed) {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      frame.remove();
      request.remove();
      resolve(confirmed);
    }

    function receive(event) {
      if (event.origin === directEndpoint.origin && event.source === frame.contentWindow
          && event.data?.type === 'feedback-receipt' && event.data.id === id) {
        finish(true);
      }
    }

    const timeout = setTimeout(() => finish(false), requestTimeout);
    window.addEventListener('message', receive);
    try {
      document.body.append(frame, request);
      request.submit();
    } catch {
      finish(false);
    }
  });
}

async function sendResponse(response, id) {
  const body = JSON.stringify({ ...response, id });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeout);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      credentials: 'omit',
      body,
      signal: controller.signal,
    });
    if (res.ok && (await res.json()).id === id) return true;
    if ([400, 413, 415].includes(res.status)) return false;
  } catch {
    // The form transport can still work when the fetch is blocked or times out.
  } finally {
    clearTimeout(timeout);
  }
  return sendViaForm(body, id);
}

function responseId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function initializeFeedback() {
  for (const form of document.querySelectorAll('[data-project-feedback] [data-feedback-form]')) {
    if (initialized.has(form)) continue;
    initialized.add(form);

    const submit = form.querySelector('button[type="submit"]');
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
        status.hidden = true;
        update();
      }
    });
    update();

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
        id = responseId();
      }
      const controls = Array.from(form.querySelectorAll('input:not(:disabled), textarea:not(:disabled)'));
      pending = true;
      submit.disabled = true;
      controls.forEach(input => { input.disabled = true; });
      form.setAttribute('aria-busy', 'true');
      try {
        saved = await sendResponse(response, id);
      } finally {
        pending = false;
        form.removeAttribute('aria-busy');
        if (!saved) {
          controls.forEach(input => { input.disabled = false; });
          update();
        }
      }

      if (!saved) return;
      submit.hidden = true;
      showStatus(quick ? 'Спасибо! Оценка сохранена.' : 'Спасибо! Ответ сохранён.');
    });
  }
}

document.addEventListener('nav', initializeFeedback);
initializeFeedback();
