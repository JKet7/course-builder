import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import Icon from '../ui/Icon.jsx';
import {
  AUDIO_DEFAULT_SPEED,
  AUDIO_SPEEDS,
  audioFileName,
  audioProgress,
  audioSeekTime,
  audioTitle,
  audioWave,
  formatAudioDuration,
  formatAudioRemaining,
  formatAudioSpeed,
  normalizeAudioSpeed,
} from '../../utils/audio.js';
import { claimAudioPlayer, releaseAudioPlayer } from '../../utils/audioPlayer.js';

/** Шаг перемотки с клавиатуры (стрелки), секунд. */
const SEEK_STEP = 5;

/** Ширина столбика волны в единицах viewBox (1 единица = шаг между столбиками). */
const WAVE_BAR_WIDTH = 0.62;

/** Длительность из данных фрагмента (0 — ещё неизвестна). */
function dataDuration(data) {
  const value = Number(data?.duration);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Полоса волны: 48 столбиков в единицах viewBox (ширина = число столбиков). */
function WaveBars({ bars }) {
  return (
    <g>
      {bars.map((height, index) => (
        <rect
          key={index}
          x={index + (1 - WAVE_BAR_WIDTH) / 2}
          y={50 - (height * 100) / 2}
          width={WAVE_BAR_WIDTH}
          height={height * 100}
          rx={WAVE_BAR_WIDTH / 2}
        />
      ))}
    </g>
  );
}

/**
 * Плеер-«голосовое сообщение» (этап 5 ТЗ «Аудио»).
 *
 * Вид как у голосового в мессенджере: круглая кнопка play/pause, волна с
 * прогрессом, время (длительность, а при проигрывании — оставшееся) и кнопка
 * «Скачать». Волна — статичная SVG-картинка по хешу файла (utils/audio.js,
 * audioWave): это не спектр записи, а одинаковый для одного url рисунок,
 * поэтому она не «дёргается» при перерисовке и её можно проверить.
 *
 * seek — клик и перетаскивание по волне (`audioSeekTime`), с клавиатуры:
 * Space — play/pause, стрелки — ±5 с, Home/End — начало и конец.
 *
 * Скорость воспроизведения — селект в строке плеера: 0.25x / 0.5x / 1x /
 * 1.5x / 2x (utils/audio.js, AUDIO_SPEEDS). Значение живёт только в плеере
 * (в data не пишется), применяется через `playbackRate`; после «Повторить»
 * элемент пересоздаётся, поэтому выбранная скорость возвращается на него
 * эффектом, а новый файл или ссылка начинают с 1x.
 *
 * Звук идёт только у одного плеера: при старте новый ставит предыдущий на
 * паузу (utils/audioPlayer.js), поэтому две записи в слайде не звучат разом.
 *
 * Ошибка воспроизведения (битый url, формат не поддерживается браузером) —
 * спокойная плашка «Не удалось воспроизвести аудио» с кнопкой «Повторить»
 * (та же схема, что у читателя теста: alert + ghost-кнопка). «Повторить»
 * пересоздаёт медиаэлемент и пробует играть заново.
 *
 * data: { fileId, url, title, duration, mimeType, size, align } — как у видео
 * и картинки; используется и в просмотре (ContentRenderer), и в редакторе
 * как предпросмотр сразу после загрузки (AudioEditor).
 *
 * onDuration(seconds) — необязательный обработчик метаданных: редактор пишет
 * длительность в data.duration (п. 6.4 ТЗ), в просмотре он не нужен.
 */
export default function AudioBubble({ data, onDuration }) {
  const url = String(data?.url ?? '').trim();
  const caption = String(data?.title ?? '').trim();
  const audioRef = useRef(null);
  const waveRef = useRef(null);

  // id для clipPath: useId в SSR выглядит как «:r1:» — оставляем только буквы
  // и цифры, чтобы ссылка url(#…) читалась одинаково в браузере и в разметке.
  const rawId = useId();
  const clipId = `audio-wave-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [failed, setFailed] = useState(false);
  // Длительность из метаданных элемента точнее сохранённой в данных (у
  // внешней ссылки data.duration вообще 0, пока редактор её не записал).
  const [metaDuration, setMetaDuration] = useState(0);
  // Номер попытки: «Повторить» пересоздаёт <audio> (key) и запускает его заново.
  const [attempt, setAttempt] = useState(0);
  // Скорость воспроизведения (0.25x–2x): только в плеере, в data не уходит.
  const [speed, setSpeed] = useState(AUDIO_DEFAULT_SPEED);

  const duration = metaDuration > 0 ? metaDuration : dataDuration(data);

  const bars = useMemo(() => audioWave({ fileId: data?.fileId, url }), [data?.fileId, url]);
  const progress = audioProgress(current, duration);
  const elapsedLabel = current > 0 ? formatAudioDuration(current) : '00:00';
  const timeLabel = current > 0 ? formatAudioRemaining(current, duration) : formatAudioDuration(duration);

  /** Пауза именно этого плеера — её вызывает реестр активного плеера. */
  const pauseSelf = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  // Смена файла или ссылки — новый источник: начинаем с нуля.
  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setDragging(false);
    setFailed(false);
    setMetaDuration(0);
  }, [url, attempt]);

  // Новый файл или ссылка — обычная скорость. «Повторить» и переключение
  // скорости того же файла выбор не сбрасывают (зависимость только от url).
  useEffect(() => {
    setSpeed(AUDIO_DEFAULT_SPEED);
  }, [url]);

  // Скорость применяется к медиаэлементу. «Повторить» создаёт элемент заново
  // (key={attempt}), поэтому эффект слушает и attempt — и объявлен раньше
  // запуска воспроизведения по attempt, чтобы скорость встала до play().
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    try {
      audio.defaultPlaybackRate = speed;
      audio.playbackRate = speed;
    } catch {
      // Совсем старый браузер без playbackRate — запись играет как есть.
    }
  }, [speed, attempt, url]);

  // Размонтирование (переход на другой слайд): пауза и освобождение реестра.
  useEffect(
    () => () => {
      pauseSelf();
      releaseAudioPlayer(pauseSelf);
    },
    [pauseSelf],
  );

  const playAudio = (audio) => {
    const promise = audio.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch((error) => {
        // Прерванный запуск (pause() сразу после play()) — не ошибка записи.
        if (error?.name !== 'AbortError') {
          setFailed(true);
          setPlaying(false);
          releaseAudioPlayer(pauseSelf);
        }
      });
    }
  };

  // «Повторить»: элемент пересоздан (attempt), пробуем играть сразу.
  useEffect(() => {
    if (attempt === 0) return;
    const audio = audioRef.current;
    if (audio) playAudio(audio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (!url) {
    return <p className="content-empty">Аудио не добавлено</p>;
  }

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) playAudio(audio);
    else audio.pause();
  };

  const seekTo = (seconds) => {
    const audio = audioRef.current;
    const next = Math.min(Math.max(Number(seconds) || 0, 0), duration);
    setCurrent(next);

    if (!audio) return;

    try {
      audio.currentTime = next;
    } catch {
      // До загрузки метаданных позиция может не приняться — просто ждём.
    }
  };

  const seekBy = (delta) => seekTo(current + delta);

  const seekFromPointer = (clientX) => {
    const rect = waveRef.current?.getBoundingClientRect?.();
    if (!rect || rect.width <= 0) return;
    seekTo(audioSeekTime((clientX - rect.left) / rect.width, duration));
  };

  const startSeek = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
    seekFromPointer(event.clientX);
  };

  const moveSeek = (event) => {
    if (dragging) seekFromPointer(event.clientX);
  };

  const endSeek = (event) => {
    if (!dragging) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setDragging(false);
  };

  const handleWaveKeyDown = (event) => {
    if (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space') {
      event.preventDefault();
      togglePlay();
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      seekBy(SEEK_STEP);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      seekBy(-SEEK_STEP);
    } else if (event.key === 'Home') {
      event.preventDefault();
      seekTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seekTo(duration);
    }
  };

  const retry = () => {
    setFailed(false);
    setCurrent(0);
    setAttempt((value) => value + 1);
  };

  const external = /^https?:\/\//i.test(url);
  const fileName = audioFileName(url);

  return (
    <figure className={`audio-bubble${dragging ? ' is-seeking' : ''}${playing ? ' is-playing' : ''}`.trim()}>
      <div className="audio-bubble__row">
        {failed ? (
          <div className="alert audio-bubble__error" role="alert">
            <Icon name="alert" size={18} />
            <span className="alert__text">Не удалось воспроизвести аудио</span>
            <Button variant="ghost" size="sm" onClick={retry}>
              Повторить
            </Button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="audio-bubble__play"
              aria-label={playing ? 'Пауза' : 'Воспроизвести'}
              aria-pressed={playing}
              title={`${playing ? 'Пауза' : 'Воспроизвести'}: ${audioTitle(data)}`}
              onClick={togglePlay}
            >
              <Icon name={playing ? 'pause' : 'play'} size={18} />
            </button>

            <div
              ref={waveRef}
              className="audio-bubble__wave"
              role="slider"
              tabIndex={0}
              aria-label="Позиция в записи"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, Math.round(duration))}
              aria-valuenow={Math.round(Math.min(current, duration))}
              aria-valuetext={`${elapsedLabel} из ${formatAudioDuration(duration)}`}
              onPointerDown={startSeek}
              onPointerMove={moveSeek}
              onPointerUp={endSeek}
              onPointerCancel={endSeek}
              onKeyDown={handleWaveKeyDown}
            >
              <svg
                className="audio-bubble__svg"
                viewBox={`0 0 ${bars.length} 100`}
                preserveAspectRatio="none"
                aria-hidden="true"
                focusable="false"
              >
                <clipPath id={clipId}>
                  <rect x="0" y="0" width={progress * bars.length} height="100" />
                </clipPath>

                <g className="audio-bubble__bars">
                  <WaveBars bars={bars} />
                </g>

                <g className="audio-bubble__bars audio-bubble__bars--played" clipPath={`url(#${clipId})`}>
                  <WaveBars bars={bars} />
                </g>
              </svg>
            </div>

            <span className="audio-bubble__time">{timeLabel}</span>

            <select
              className={`audio-bubble__speed${speed === AUDIO_DEFAULT_SPEED ? '' : ' is-changed'}`}
              value={speed}
              aria-label="Скорость воспроизведения"
              title={`Скорость воспроизведения: ${formatAudioSpeed(speed)}`}
              onChange={(event) => setSpeed(normalizeAudioSpeed(event.target.value))}
            >
              {AUDIO_SPEEDS.map((value) => (
                <option key={value} value={value}>
                  {formatAudioSpeed(value)}
                </option>
              ))}
            </select>
          </>
        )}

        <a
          className="audio-bubble__download"
          href={url}
          download={fileName}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
          aria-label="Скачать аудио"
          title="Скачать аудио"
        >
          <Icon name="download" size={16} />
        </a>
      </div>

      {caption && <figcaption className="audio-bubble__title">{caption}</figcaption>}

      <audio
        key={attempt}
        ref={audioRef}
        className="audio-bubble__media"
        src={url}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const total = event.currentTarget.duration;
          if (Number.isFinite(total) && total > 0) {
            setMetaDuration(total);
            onDuration?.(total);
          }
        }}
        onTimeUpdate={(event) => {
          if (!dragging) setCurrent(event.currentTarget.currentTime || 0);
        }}
        onPlay={() => {
          setPlaying(true);
          setFailed(false);
          claimAudioPlayer(pauseSelf);
        }}
        onPause={() => setPlaying(false)}
        onEnded={(event) => {
          setPlaying(false);
          setCurrent(0);
          releaseAudioPlayer(pauseSelf);
          try {
            event.currentTarget.currentTime = 0;
          } catch {
            // Позиция уже сброшена браузером — ничего страшного.
          }
        }}
        onError={() => {
          setPlaying(false);
          setFailed(true);
          releaseAudioPlayer(pauseSelf);
        }}
      />
    </figure>
  );
}
