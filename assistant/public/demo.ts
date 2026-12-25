import { createAssistant, type AssistantState } from '@assistant/sdk';

const output = document.querySelector('output')!;
const buttons = document.querySelectorAll<HTMLButtonElement>('#states button');
const galleryButton = document.querySelector<HTMLButtonElement>('#gallery')!;
const booksButton = document.querySelector<HTMLButtonElement>('#books')!;
const assistant = await createAssistant({
  container: '#assistant',
  url: location.origin,
  onAction: ({ type, label }) => {
    assistant.restore(null);
    changeState(type === 'select' ? 'happy' : 'watching');
    output.textContent = label;
  }
}).catch(error => {
  output.textContent = 'Не удалось подключить ассистента. Обновите страницу.';
  throw error;
});

const tools = assistant.getTools();
galleryButton.disabled = !tools.some(t => t.name === 'show_movie_gallery');
booksButton.disabled = !tools.some(t => t.name === 'show_book_gallery');

function changeState(state: AssistantState) {
  assistant.setState(state);
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.value === state));
  output.textContent = `assistant.setState('${state}')`;
}

for (const button of buttons) {
  button.onclick = () => {
    assistant.restore(null);
    changeState(button.value as AssistantState);
  };
}

async function show(name: string, input: unknown) {
  try {
    const tool = assistant.getTools().find(t => t.name === name);
    if (!tool) throw new Error('Tool unavailable');
    changeState('idle');
    await tool.execute(input);
    output.textContent = `await assistant.getTools().find(t => t.name === '${name}').execute(input)`;
  } catch {
    output.textContent = 'Не удалось открыть витрину. Обновите страницу.';
  }
}

galleryButton.onclick = () => show('show_movie_gallery', {
  movies: [
    { id: 'a', title: 'Пробный сеанс', genre: 'Драма' },
    { id: 'b', title: 'Планета 42', genre: 'Фантастика' },
    { id: 'c', title: 'Поворот налево', genre: 'Комедия' }
  ]
});

booksButton.onclick = () => show('show_book_gallery', {
  books: [
    { title: 'Пикник на обочине', author: 'Братья Стругацкие' },
    { title: 'Книжная лавка', author: 'Пенелопа Фицджеральд' },
    { title: 'Невидимые города', author: 'Итало Кальвино' }
  ]
});
