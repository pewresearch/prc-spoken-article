/**
 * Listening history plays waiting to be sent, and the requests that send and clear them.
 *
 * The player queues each play and sends the queue in one POST on pause or
 * page hide. The route takes 100 plays at most and keeps the newest 100.
 */

export const MAX_BATCH = 100;

// Browsers refuse a keepalive request whose body, with the other keepalive
// requests in flight, is over 64 KiB.
const KEEPALIVE_MAX_BYTES = 60000;

/**
 * Add a play. A later play of the same post replaces the earlier one.
 *
 * @param {Array<Object>} queue Plays, oldest first.
 * @param {Object}        entry The play, with `postId`.
 * @param {number}        max   Most plays kept. The oldest go first.
 * @return {Array<Object>} The new queue, oldest first.
 */
export function queuePlay(queue, entry, max = MAX_BATCH) {
	const next = queue.filter(
		(item) => String(item.postId) !== String(entry.postId)
	);
	next.push(entry);
	return next.slice(-max);
}

/**
 * Put plays that failed to send back in front of plays queued since.
 *
 * @param {Array<Object>} failed Plays of the failed request.
 * @param {Array<Object>} queue  Plays queued after that request.
 * @return {Array<Object>} The new queue, oldest first.
 */
export function requeue(failed, queue) {
	return queue.reduce((next, entry) => queuePlay(next, entry), failed);
}

/**
 * `fetch()` options that send the plays in one POST.
 *
 * @param {Array<Object>}          entries Plays, MAX_BATCH at most.
 * @param {Object<string, string>} headers The reader's auth headers.
 * @return {Object} Options for `fetch()`.
 */
export function batchRequest(entries, headers) {
	const body = JSON.stringify({ entries });
	return {
		method: 'POST',
		headers,
		body,
		keepalive: new TextEncoder().encode(body).length <= KEEPALIVE_MAX_BYTES,
	};
}

/**
 * Whether to send the plays again later: a network error (status 0) or a server error.
 *
 * @param {number} status HTTP status.
 * @return {boolean} True to requeue.
 */
export function shouldRetry(status) {
	return 0 === status || status >= 500;
}

/**
 * The queue of one page, and the requests that send and clear it.
 *
 * A clear sends a keepalive DELETE at once, so it still reaches the server
 * when the tab closes. When POSTs are open, it sends the DELETE again after
 * they settle, so a late POST cannot bring cleared plays back while the page
 * stays open. A POST still open when the page closes can land after both
 * DELETEs; only the server could order those. A batch sent
 * before a clear is never put back in the queue. A POST sent while the
 * clear is in flight waits for it. Otherwise a POST starts at once, so it
 * can still start during page hide.
 *
 * @param {Object}   options
 * @param {string}   options.url        The listening-history route.
 * @param {Function} options.getHeaders Returns the reader's auth headers, or null.
 * @param {Function} options.send       `fetch()`.
 * @return {{add: Function, flush: Function, clear: Function, size: Function}} The queue.
 */
export function createHistorySync({ url, getHeaders, send }) {
	let queue = [];
	let generation = 0;
	let posts = Promise.resolve();
	let open = 0;
	let clearing = null;

	return {
		add(entry) {
			queue = queuePlay(queue, entry);
		},

		flush() {
			const headers = 0 === queue.length ? null : getHeaders();
			if (!headers) {
				return Promise.resolve();
			}
			const entries = queue;
			const batch = generation;
			queue = [];
			const post = () =>
				send(url, batchRequest(entries, headers)).then(
					(r) => shouldRetry(r.status),
					() => true
				);
			open += 1;
			const sent = (clearing ? clearing.then(post) : post()).then(
				(retry) => {
					open -= 1;
					if (retry && batch === generation) {
						queue = requeue(entries, queue);
					}
				}
			);
			posts = Promise.all([posts, sent]).catch(() => {});
			return sent;
		},

		clear(headers) {
			generation += 1;
			queue = [];
			const remove = () =>
				send(url, { method: 'DELETE', headers, keepalive: true }).catch(
					() => {}
				);
			const now = remove();
			const cleared = (
				0 === open ? now : Promise.all([now, posts.then(remove)])
			).then(() => {
				if (clearing === cleared) {
					clearing = null;
				}
			});
			clearing = cleared;
			return cleared;
		},

		size() {
			return queue.length;
		},
	};
}

/**
 * The history map in a successful GET body, or null when the body is not one.
 *
 * @param {*} body Parsed JSON.
 * @return {Object|null} `{ [postId]: entry }`, or null.
 */
export function historyFromBody(body) {
	if (Array.isArray(body)) {
		return 0 === body.length ? {} : null;
	}
	return body && 'object' === typeof body ? body : null;
}
