import { showGallery } from './gallery.js';
import type { AssistantView, ToolDefinition } from '@assistant/sdk';

interface Skill extends ToolDefinition {
  render(view: AssistantView, select: (id: string) => void): void;
  prepare(input: unknown): Pick<AssistantView, 'input' | 'actions'>;
}

export type Card = { id: string; title: string; year?: number; genre?: string; author?: string };

function gallery(key: string, name: string, subject: string, detail: 'genre' | 'author'): Skill {
  return {
    name, version: 1,
    description: `Покажи готовый список ${subject} как карточки для выбора. Подбери варианты самостоятельно или получи из другого источника. Передай список один раз и назови те же варианты в ответе.`,
    inputSchema: {
      type: 'object', required: [key],
      properties: {
        [key]: {
          type: 'array', minItems: 1, maxItems: 12,
          items: {
            type: 'object', required: ['title'],
            properties: {
              title: { type: 'string', minLength: 1, maxLength: 160 },
              id: { type: 'string', pattern: '^[a-zA-Z0-9_.-]{1,128}$' },
              year: { type: 'integer', minimum: 1000, maximum: 9999 },
              [detail]: { type: 'string', maxLength: 64 }
            }
          }
        }
      }
    },
    render(view, select) {
      const cards = view.input[key];
      if (Array.isArray(cards)) showGallery(view.id, cards, select);
    },
    prepare(input) {
      const items = (input as Record<string, unknown> | null)?.[key];
      if (!Array.isArray(items) || !items.length || items.length > 12) throw new RangeError('Expected 1–12 cards');
      const cards = items.map((item, index): Card => {
        if (!item || typeof item !== 'object') throw new TypeError('Expected card');
        const { id = 'card-' + (index + 1), title, year, [detail]: info } = item;
        if (typeof id !== 'string' || !/^[\w.-]{1,128}$/.test(id) ||
            typeof title !== 'string' || !title.trim() || title.length > 160 ||
            (year !== undefined && (!Number.isInteger(year) || year < 1000 || year > 9999)) ||
            (info !== undefined && (typeof info !== 'string' || info.length > 64))) throw new TypeError('Invalid card');
        return { id, title: title.trim(), year, [detail]: info?.trim() };
      });
      const actions = cards.map(({ id, title, year }) => ({
        id, label: 'Выбираю «' + title + '»' + (year ? ' (' + year + ')' : '')
      }));
      if (new Set(actions.map(a => a.id)).size !== actions.length ||
          new Set(actions.map(a => a.label)).size !== actions.length) throw new Error('Duplicate choice');
      return { input: { [key]: cards }, actions };
    }
  };
}

const skills = [
  gallery('movies', 'show_movie_gallery', 'фильмов', 'genre'),
  gallery('books', 'show_book_gallery', 'книг', 'author')
];
export const registry = new Map(skills.map(skill => [skill.name, skill]));
export const definitions = skills.map(({ name, version, description, inputSchema }) =>
  ({ name, version, description, inputSchema }));
