import './style.css';
import { Game } from './game';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

const game = new Game(byId('app'));
const menu = byId('menu');
const pause = byId('pause');
const hud = byId('hud');
const continueButton = byId<HTMLButtonElement>('continue-button');
const newGameButton = byId<HTMLButtonElement>('new-game-button');
const resumeButton = byId<HTMLButtonElement>('resume-button');
const saveButton = byId<HTMLButtonElement>('save-button');
const restartButton = byId<HTMLButtonElement>('restart-button');
const saveStatus = byId('save-status');

if (game.hasSave()) {
  continueButton.classList.remove('hidden');
}

game.onPauseRequest = () => {
  pause.classList.remove('hidden');
  hud.classList.add('hidden');
};

function showGame(): void {
  menu.classList.add('hidden');
  pause.classList.add('hidden');
  hud.classList.remove('hidden');
}

continueButton.addEventListener('click', () => {
  showGame();
  game.start(false);
});

newGameButton.addEventListener('click', () => {
  if (game.hasSave() && !window.confirm('Начать новую игру? Текущее сохранение будет удалено.')) {
    return;
  }
  showGame();
  game.start(true);
});

resumeButton.addEventListener('click', () => {
  pause.classList.add('hidden');
  hud.classList.remove('hidden');
  game.resume();
});

saveButton.addEventListener('click', () => {
  game.save();
  saveStatus.textContent = 'Сохранение сохранено.';
});

restartButton.addEventListener('click', () => {
  if (!window.confirm('Удалить сохранение и начать заново?')) {
    return;
  }
  game.clearSave();
  window.location.reload();
});
