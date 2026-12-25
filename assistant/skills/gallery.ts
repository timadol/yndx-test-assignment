import type { Card } from './registry.js';

export function showGallery(viewId: string, cards: Card[], select: (id: string) => void) {
  const gallery = document.querySelector<HTMLElement>('#gallery')!;
  const artwork = document.querySelectorAll('template');
  if (gallery.dataset.view === viewId) return;
  gallery.dataset.view = viewId;
  gallery.replaceChildren();
  gallery.hidden = false;
  for (const [index, card] of cards.entries()) {
    const button = document.createElement('button');
    const title = document.createElement('b');
    const info = document.createElement('small');
    button.dataset.number = String(index + 1).padStart(2, '0');
    button.append(artwork[index % artwork.length].content.cloneNode(true));
    button.title = card.title;
    title.textContent = card.title;
    info.textContent = [card.author, card.year, card.genre].filter(Boolean).join(' · ');
    button.append(title, info);
    button.onclick = () => select(card.id);
    gallery.append(button);
  }
  gallery.scrollLeft = 0;
}
