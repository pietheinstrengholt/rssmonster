const input = document.querySelector('#server');
const params = new URLSearchParams(location.search);
const previous = document.querySelector('#previous');
const submit = document.querySelector('button');
const status = document.querySelector('[role=status]');
input.value = params.get('current') || '';
status.textContent = params.get('message');
if (params.has('starting')) submit.disabled = input.disabled = true;
else if (input.value && status.textContent) submit.textContent = 'Retry';
input.addEventListener('input', () => { submit.textContent = 'Connect'; });
previous.hidden = !params.get('saved') || params.get('saved') === input.value;
previous.addEventListener('click', () => {
  input.value = params.get('saved');
  document.querySelector('form').requestSubmit();
});
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  submit.disabled = previous.disabled = input.disabled = true;
  status.textContent = 'Connecting…';
  location.search = new URLSearchParams({ server: input.value.trim() }).toString();
});
