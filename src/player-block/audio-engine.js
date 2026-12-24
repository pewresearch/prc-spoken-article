import { saveState, clearState } from './session-storage';
import { updateMediaSessionMetadata } from './media-session';
import { resumableTime } from './resume-position';

let blockRoot = null;
let playRequestId = 0;
let loadId = 0;

export function setBlockRoot(el) {
	blockRoot = el;
}

/**
 * Drops the outcome of any play() call still in flight, so a late result
 * cannot overwrite what the user did since.
 */
export function cancelPendingPlay() {
	playRequestId += 1;
}

export function getAudio() {
	return blockRoot?.querySelector('[data-wp-ref="audioElement"]');
}

export function getDialog() {
	return blockRoot?.querySelector('[data-wp-ref="playerDialog"]');
}

/**
 * Seek to a resume position once the audio's length is known. A position
 * near the start or the end starts over. Never starts playback.
 *
 * @param {Object} ctx      Player context.
 * @param {number} position Seconds into the audio.
 */
export function seekToResume(ctx, position) {
	const audio = getAudio();
	if (!audio) {
		return;
	}
	const sourceUrl = audio.querySelector('source')?.getAttribute('src');
	const seek = () => {
		// The reader may have loaded another article before metadata arrived.
		if (audio.querySelector('source')?.getAttribute('src') !== sourceUrl) {
			return;
		}
		audio.currentTime = resumableTime(position, audio.duration);
		ctx.currentTime = audio.currentTime;
	};
	if (audio.readyState >= 1) {
		seek();
	} else {
		audio.addEventListener('loadedmetadata', seek, { once: true });
	}
}

/**
 * Loads audio into the player and starts playback.
 * Shared by both onPendingAudio (trigger click) and onInit (session restore).
 *
 * `onPlay` runs once play() resolves. `onBlocked` runs when the browser
 * rejects play() with NotAllowedError, for example autoplay without a user
 * gesture. The audio stays loaded and the dialog stays open in both cases.
 * A newer loadAndPlay() call or cancelPendingPlay() silences both callbacks.
 * Before the audio is ready, cancelPendingPlay() stops the dialog opening and
 * play() but still applies duration, resume position, and playback rate. A
 * newer loadAndPlay() call drops the older load completely.
 *
 * With `resume`, a `savedTime` near the start or the end of the audio starts
 * over. The seek waits for loadedmetadata, so iOS takes it.
 *
 * @param {Object}   ctx               Player block context.
 * @param {string}   audioUrl          Audio file URL.
 * @param {number}   savedTime         Position to resume from, in seconds.
 * @param {boolean}  shouldPlay        Whether to call play() once the audio is ready.
 * @param {Object}   options           Optional callbacks and flags.
 * @param {Function} options.onPlay    Runs after play() resolves.
 * @param {Function} options.onBlocked Runs after play() is rejected.
 * @param {boolean}  options.resume    Apply the resume rules to `savedTime`.
 */
export function loadAndPlay(
	ctx,
	audioUrl,
	savedTime = 0,
	shouldPlay = true,
	{ onPlay, onBlocked, resume = false } = {}
) {
	const audio = getAudio();
	if (!audio) {
		return;
	}

	const dialog = getDialog();
	playRequestId += 1;
	const requestId = playRequestId;
	loadId += 1;
	const thisLoadId = loadId;

	const onReady = () => {
		audio.removeEventListener('loadedmetadata', onReady);
		audio.removeEventListener('error', onError);

		if (thisLoadId !== loadId) {
			return;
		}

		if (isFinite(audio.duration)) {
			ctx.totalDuration = audio.duration;
		}

		const startTime = resume
			? resumableTime(savedTime, audio.duration)
			: savedTime;
		if (startTime > 0) {
			audio.currentTime = Math.min(startTime, audio.duration || 0);
			ctx.currentTime = audio.currentTime;
		}

		audio.playbackRate = ctx.playbackRate;

		if (requestId !== playRequestId) {
			return;
		}

		if (dialog && !dialog.open) {
			dialog.show();
		}
		ctx.isPlayerOpen = true;

		updateMediaSessionMetadata(ctx);

		if (shouldPlay) {
			audio.play().then(
				() => {
					if (requestId !== playRequestId) {
						return;
					}
					ctx.isPlaying = true;
					onPlay?.();
					saveState(ctx);
				},
				(error) => {
					if (requestId !== playRequestId) {
						return;
					}
					ctx.isPlaying = false;
					if (error?.name === 'NotAllowedError') {
						onBlocked?.();
					}
				}
			);
		}
	};

	const onError = () => {
		audio.removeEventListener('loadedmetadata', onReady);
		audio.removeEventListener('error', onError);
		clearState();
	};

	const source = audio.querySelector('source');
	const currentSrc = source?.getAttribute('src') || '';
	const sameSource = currentSrc === audioUrl;

	if (sameSource && audio.readyState >= 1) {
		onReady();
	} else {
		audio.addEventListener('loadedmetadata', onReady);
		audio.addEventListener('error', onError);
		if (!sameSource) {
			if (source) {
				source.src = audioUrl;
			}
			audio.load();
		}
	}
}
