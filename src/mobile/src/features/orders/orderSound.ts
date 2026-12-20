import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';

/**
 * Сигнал «нове замовлення» (рішення Марії, 2026-12-15) — власний короткий звук `assets/sounds/new-order.wav`
 * (генерує `scripts/generate-order-sound.mjs`). Решта коду бібліотеку звуку не імпортує — лише цей модуль.
 * iOS: у беззвучному режимі сигнал не лунає (`playsInSilentMode: false`). Android грає через медіапотік —
 * беззвучний режим дзвінка його не глушить (відоме обмеження, PRD 2.10). Звук не перебиває музику інших застосунків.
 * Будь-яка помилка відтворення ковтається: картка й цифра на вкладці працюють і без звуку.
 */
let player: AudioPlayer | null = null;

function ensurePlayer(): AudioPlayer {
  if (!player) {
    void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => undefined);
    player = createAudioPlayer(require('../../../assets/sounds/new-order.wav'));
  }
  return player;
}

export function playNewOrderSound(): void {
  try {
    const p = ensurePlayer();
    void Promise.resolve(p.seekTo(0))
      .then(() => p.play())
      .catch(() => undefined);
  } catch {
    // Звук недоступний (веб без дотику користувача, збій модуля) — без сигналу.
  }
}
