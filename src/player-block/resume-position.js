/**
 * Where to resume an article: this tab's position or the reader's listening history.
 *
 * A position is `{ position, at, duration }`: seconds into the audio, the
 * time it was saved in milliseconds, and the audio length in seconds (0 when
 * not known). The newer position wins. A position near the start or the end
 * means "start over".
 */

export const RESUME_FLAG = 'user-accounts/spoken-article-resume';

export const MIN_RESUME_SECONDS = 5;

export const END_MARGIN_SECONDS = 5;

/**
 * Seconds in a duration label such as `5:32` or `1:02:03`.
 *
 * @param {string|number} label Duration label, or seconds.
 * @return {number} Seconds, or 0 when the label is not a duration.
 */
export function parseDuration(label) {
	if ('number' === typeof label) {
		return isFinite(label) && label > 0 ? label : 0;
	}
	if ('string' !== typeof label || !/^\d+(:\d{1,2}){0,2}$/.test(label)) {
		return 0;
	}
	return label
		.split(':')
		.reduce((total, part) => total * 60 + parseInt(part, 10), 0);
}

/**
 * The position to seek to, or 0 to start over.
 *
 * @param {number} position Seconds into the audio.
 * @param {number} duration Audio length in seconds, or 0 when not known.
 * @return {number} Seconds.
 */
export function resumableTime(position, duration = 0) {
	if (!isFinite(position) || position < MIN_RESUME_SECONDS) {
		return 0;
	}
	if (
		isFinite(duration) &&
		duration > 0 &&
		position > duration - END_MARGIN_SECONDS
	) {
		return 0;
	}
	return position;
}

/**
 * The position of a listening history entry.
 *
 * @param {Object|undefined} entry `{ playProgress, lastPlayedAt, duration }`, `lastPlayedAt` in Unix seconds.
 * @return {Object|null} Position, or null when the entry has none.
 */
export function cloudPosition(entry) {
	if (!entry || !isFinite(entry.playProgress) || !entry.lastPlayedAt) {
		return null;
	}
	return {
		position: Number(entry.playProgress),
		at: Number(entry.lastPlayedAt) * 1000,
		duration: parseDuration(entry.duration),
	};
}

/**
 * The position of this tab's saved player state, when it is the same post.
 *
 * @param {Object|null}   saved  State from getSavedState(), `savedAt` in milliseconds.
 * @param {number|string} postId The post to resume.
 * @return {Object|null} Position, or null.
 */
export function localPosition(saved, postId) {
	if (!saved || String(saved.postId) !== String(postId)) {
		return null;
	}
	return {
		position: Number(saved.currentTime) || 0,
		at: Number(saved.savedAt) || 0,
		duration: 0,
	};
}

/**
 * Pick the newer position. History wins only when it is newer than this tab.
 *
 * @param {Object|null} local This tab's position.
 * @param {Object|null} cloud The listening history position.
 * @return {{time: number, source: string}} Seconds to seek to (0 to start
 *         over), and `local`, `cloud`, or `none`.
 */
export function pickResume(local, cloud) {
	const newest = cloud && (!local || cloud.at > local.at) ? cloud : local;
	if (!newest) {
		return { time: 0, source: 'none' };
	}
	return {
		time: resumableTime(newest.position, newest.duration),
		source: newest === cloud ? 'cloud' : 'local',
	};
}

/**
 * Listening history from the server, keeping a local entry only where it is
 * newer than the server's entry for that post. The server's list decides
 * which posts are in it.
 *
 * @param {Object} local  `{ [postId]: entry }` in the page.
 * @param {Object} remote `{ [postId]: entry }` from the server.
 * @return {Object} The merged history.
 */
export function mergeHistory(local, remote) {
	const merged = { ...remote };
	for (const [postId, entry] of Object.entries(local || {})) {
		const theirs = merged[postId];
		if (theirs && (entry?.lastPlayedAt || 0) > (theirs.lastPlayedAt || 0)) {
			merged[postId] = entry;
		}
	}
	return merged;
}

const SYSTEM_CLOCK = {
	now: () => Date.now(),
	setTimeout: (fn, ms) => setTimeout(fn, ms),
	clearTimeout: (timer) => clearTimeout(timer),
};

/**
 * Run `send` at most once per `wait` ms. A call inside the wait runs once at
 * its end. `now()` runs at once and cancels the waiting run.
 *
 * @param {Function} send               What to run.
 * @param {number}   wait               Milliseconds between runs.
 * @param {Object}   clock              Timer functions, for tests.
 * @param {Function} clock.now          Returns the time in milliseconds.
 * @param {Function} clock.setTimeout   setTimeout.
 * @param {Function} clock.clearTimeout clearTimeout.
 * @return {{request: Function, now: Function}} The throttle.
 */
export function createThrottle(send, wait, clock = SYSTEM_CLOCK) {
	let last = -Infinity;
	let timer = null;

	const run = () => {
		if (null !== timer) {
			clock.clearTimeout(timer);
			timer = null;
		}
		last = clock.now();
		send();
	};

	return {
		request() {
			const left = last + wait - clock.now();
			if (left <= 0) {
				run();
			} else if (null === timer) {
				timer = clock.setTimeout(run, left);
			}
		},
		now: run,
	};
}
