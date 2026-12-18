/**
 * Один активный аудиоплеер на страницу (п. 5.3 ТЗ «Аудио»).
 *
 * Плеер-«голосовое сообщение» (components/content/AudioBubble.jsx) при старте
 * сообщает о себе здесь, а предыдущий получает сигнал «встань на паузу».
 * Так две записи в одном слайде (или в соседних) не звучат одновременно.
 *
 * Это обычная переменная модуля, а не стор и не DOM-событие: AudioBubble
 * вызывается в теории, памятке и глоссарии, а в SSR и в проверках нет ни
 * window, ни document — модуль должен работать и там.
 */

/** Стоп-функция активного плеера (или null, если никто не играет). */
let activePause = null;

/**
 * Заявить плеер активным. Предыдущий активный плеер сразу ставится на паузу.
 * pauseSelf — функция без аргументов, останавливающая этот плеер.
 */
export function claimAudioPlayer(pauseSelf) {
  if (typeof pauseSelf !== 'function') return;

  const previous = activePause;
  activePause = pauseSelf;

  if (previous && previous !== pauseSelf) {
    try {
      previous();
    } catch {
      // Предыдущий плеер уже размонтирован — пауза ему не нужна.
    }
  }
}

/**
 * Освободить место активного плеера (пауза, конец записи, размонтирование).
 * Чужой активный плеер при этом не трогаем: освобождает только владелец.
 */
export function releaseAudioPlayer(pauseSelf) {
  if (activePause === pauseSelf) activePause = null;
}

/** Играет ли сейчас этот плеер (для проверок и отладки). */
export function isActiveAudioPlayer(pauseSelf) {
  return activePause !== null && activePause === pauseSelf;
}

/** Есть ли сейчас активный плеер вообще. */
export function hasActiveAudioPlayer() {
  return activePause !== null;
}
