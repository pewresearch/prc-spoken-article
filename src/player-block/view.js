/* eslint-disable max-lines */
/* global gtag */
/**
 * WordPress Dependencies
 */
import { store, getContext, getElement } from '@wordpress/interactivity';

/**
 * Internal Dependencies
 */
import { SPEEDS, formatTime, isIOS } from './utils';
import {
	saveState,
	clearState,
	getSavedState,
	saveQueue,
	loadQueue,
} from './session-storage';
import { getUserHeaders, isUserLoggedIn } from './user-auth';
import { consumeHotLinkParam, findPermalinkArticleAudio } from './hot-link';
import {
	registerMediaSessionHandlers,
	updateMediaSessionMetadata,
	updateMediaSessionPosition,
} from './media-session';
import {
	setBlockRoot,
	getAudio,
	getDialog,
	loadAndPlay,
	cancelPendingPlay,
} from './audio-engine';
import { createHistorySync, historyFromBody } from './history-queue';

const restBase = window.prcPlatform.siteUrl;
const historyUrl = `${restBase}/wp-json/prc-api/v3/user-accounts/listening-history`;
let restored = false;
let libraryFetched = false;
let lastSaveTime = 0;
let savedArticleTitle = '';
let pendingInterstitialAudioUrl = '';

// queueEnabled comes from server state; a page without it keeps the queue on.
function isQueueEnabled() {
	return state.queueEnabled !== false;
}

// keepalive lets a POST finish after page hide; sendBeacon cannot send the auth headers.
const listeningHistory = createHistorySync({
	url: historyUrl,
	getHeaders: getUserHeaders,
	send: (input, init) => fetch(input, init),
});

function flushHistory() {
	listeningHistory.flush();
}

function toPendingAudio(source) {
	return {
		audioUrl: source.audioUrl,
		postTitle: source.postTitle,
		postUrl: source.postUrl,
		postId: source.postId,
		duration: source.duration,
		playCountEndpoint: source.playCountEndpoint,
		interstitialAudioUrl: source.interstitialAudioUrl || '',
		interstitialDuration: source.interstitialDuration || '',
	};
}

/**
 * Runs once per loaded track: gtag event, play count POST, and history entry.
 *
 * @param {Object} ctx Player block context.
 */
function trackPlay(ctx) {
	if (ctx.hasTrackedPlay) {
		return;
	}
	ctx.hasTrackedPlay = true;

	if (typeof gtag === 'function') {
		gtag('event', 'spoken_article_play', {
			post_id: ctx.postId,
			article_title: ctx.postTitle,
			duration: ctx.duration,
		});
	}

	if (ctx.playCountEndpoint) {
		fetch(ctx.playCountEndpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
		}).catch(() => {});
	}

	logPlayToHistory(ctx);
}

function logPlayToHistory(ctx) {
	if (!ctx.postId) {
		return;
	}

	const postId = String(ctx.postId);
	const now = Math.floor(Date.now() / 1000);

	state.userLibrary = {
		...state.userLibrary,
		history: {
			...state.userLibrary.history,
			[postId]: {
				postTitle: ctx.postTitle,
				audioUrl: ctx.audioUrl,
				postUrl: ctx.postUrl,
				duration: ctx.duration,
				lastPlayedAt: now,
				playProgress: ctx.currentTime || 0,
			},
		},
	};

	listeningHistory.add({
		postId: ctx.postId,
		postTitle: ctx.postTitle,
		audioUrl: ctx.audioUrl,
		postUrl: ctx.postUrl,
		duration: ctx.duration,
		playProgress: ctx.currentTime || 0,
		playedAt: now,
	});
}

const { state, actions } = store('prc-spoken-article/player', {
	state: {
		pendingAudio: null,
		queue: [],
		userLibrary: { history: {}, saved: {} },
		isLibraryOpen: false,
		libraryTab: 'queue',
		queueAddedToast: '',

		get isUserLoggedIn() {
			return isUserLoggedIn();
		},

		get showIOSResumePrompt() {
			const ctx = getContext();
			return isIOS() && ctx.hasAudio && !ctx.isPlaying && !ctx.isExpanded;
		},

		get progressPercent() {
			const ctx = getContext();
			if (!ctx.totalDuration) {
				return 0;
			}
			return (ctx.currentTime / ctx.totalDuration) * 100;
		},
		get elapsedFormatted() {
			const ctx = getContext();
			return formatTime(ctx.currentTime);
		},
		get remainingFormatted() {
			const ctx = getContext();
			const remaining = Math.max(
				0,
				(ctx.totalDuration || 0) - (ctx.currentTime || 0)
			);
			return `-${formatTime(remaining)}`;
		},
		get speedLabel() {
			const ctx = getContext();
			return `${ctx.playbackRate}x`;
		},

		get currentArticleSaved() {
			const ctx = getContext();
			if (!ctx.postId || !state.userLibrary?.saved) {
				return false;
			}
			return !!state.userLibrary.saved[String(ctx.postId)];
		},

		get isQueueTab() {
			return state.libraryTab === 'queue';
		},
		get isSavedTab() {
			return state.libraryTab === 'saved';
		},
		get isHistoryTab() {
			return state.libraryTab === 'history';
		},

		get hasQueueItems() {
			return state.queue.length > 0;
		},
		get hasSavedItems() {
			return state.savedList.length > 0;
		},
		get hasHistoryItems() {
			return state.historyList.length > 0;
		},

		get historyList() {
			const history = state.userLibrary?.history || {};
			return Object.entries(history)
				.map(([id, item]) => ({
					...item,
					postId: id,
				}))
				.sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0));
		},

		get savedList() {
			const saved = state.userLibrary?.saved || {};
			return Object.entries(saved)
				.map(([id, item]) => ({
					...item,
					postId: id,
				}))
				.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
		},
	},
	actions: {
		requestPlay() {
			state.pendingAudio = toPendingAudio(getContext());
		},

		onTriggerKeydown(event) {
			if (event.key !== 'Enter' && event.key !== ' ') {
				return;
			}
			event.preventDefault();
			actions.requestPlay();
		},

		closePlayer() {
			cancelPendingPlay();
			const context = getContext();
			const audio = getAudio();
			const dialog = getDialog();

			if (audio) {
				audio.pause();
			}
			if (dialog?.open) {
				dialog.close();
			}
			context.isPlaying = false;
			context.isPlayerOpen = false;
			context.isExpanded = false;
			context.isReadyToPlay = false;
			state.isLibraryOpen = false;
			clearState();
		},

		onDialogClose() {
			cancelPendingPlay();
			const context = getContext();
			context.isPlayerOpen = false;
			context.isPlaying = false;
			context.isExpanded = false;
			context.isReadyToPlay = false;
			state.isLibraryOpen = false;
			clearState();
		},

		toggleExpand() {
			const context = getContext();
			context.isExpanded = !context.isExpanded;
			saveState(context);
		},

		togglePlay() {
			const audio = getAudio();
			if (!audio) {
				return;
			}

			cancelPendingPlay();
			const context = getContext();
			const dialog = getDialog();

			if (!dialog?.open) {
				dialog?.show();
				context.isPlayerOpen = true;
			}

			if (context.isPlaying) {
				audio.pause();
				context.isPlaying = false;
			} else {
				audio.play();
				context.isPlaying = true;
				context.isReadyToPlay = false;

				updateMediaSessionMetadata(context);
				trackPlay(context);
			}

			saveState(context);
		},

		updateTime() {
			const context = getContext();
			const audio = getAudio();

			if (audio && isFinite(audio.currentTime)) {
				context.currentTime = audio.currentTime;
			}

			const now = Date.now();
			if (now - lastSaveTime >= 1000) {
				lastSaveTime = now;
				saveState(context);
				updateMediaSessionPosition(context);
			}
		},

		onLoadedMetadata() {
			const context = getContext();
			const audio = getAudio();

			if (audio && isFinite(audio.duration)) {
				context.totalDuration = audio.duration;
			}
		},

		onEnded() {
			const context = getContext();

			if (context.isPlayingInterstitial) {
				context.isPlayingInterstitial = false;
				context.postTitle = savedArticleTitle;
				savedArticleTitle = '';

				if (isQueueEnabled() && state.queue.length > 0) {
					const next = state.queue[0];
					state.queue = state.queue.slice(1);
					saveQueue(state.queue);

					context.audioUrl = next.audioUrl;
					context.postTitle = next.postTitle;
					context.postUrl = next.postUrl;
					context.postId = next.postId;
					context.duration = next.duration;
					context.playCountEndpoint = next.playCountEndpoint;
					context.hasTrackedPlay = false;
					context.hasAudio = true;

					pendingInterstitialAudioUrl =
						next.interstitialAudioUrl || '';

					loadAndPlay(context, next.audioUrl);
					return;
				}

				context.isPlaying = false;
				context.currentTime = 0;
				clearState();
				return;
			}

			if (pendingInterstitialAudioUrl) {
				savedArticleTitle = context.postTitle;
				context.postTitle =
					context.interstitialLabel ||
					'A message from Pew Research Center';
				context.isPlayingInterstitial = true;

				const interstitialUrl = pendingInterstitialAudioUrl;
				pendingInterstitialAudioUrl = '';

				loadAndPlay(context, interstitialUrl);
				return;
			}

			if (isQueueEnabled() && state.queue.length > 0) {
				const next = state.queue[0];
				state.queue = state.queue.slice(1);
				saveQueue(state.queue);

				context.audioUrl = next.audioUrl;
				context.postTitle = next.postTitle;
				context.postUrl = next.postUrl;
				context.postId = next.postId;
				context.duration = next.duration;
				context.playCountEndpoint = next.playCountEndpoint;
				context.hasTrackedPlay = false;
				context.hasAudio = true;

				pendingInterstitialAudioUrl = next.interstitialAudioUrl || '';

				loadAndPlay(context, next.audioUrl);
				return;
			}

			context.isPlaying = false;
			context.currentTime = 0;
			clearState();
		},

		seek() {
			const context = getContext();
			const audio = getAudio();
			if (!audio || !context.totalDuration) {
				return;
			}
			const { ref } = getElement();
			const percent = parseFloat(ref.value);
			audio.currentTime = (percent / 100) * context.totalDuration;
			context.currentTime = audio.currentTime;
		},

		skipBack() {
			const context = getContext();
			if (context.isPlayingInterstitial) {
				return;
			}
			const audio = getAudio();
			if (!audio) {
				return;
			}
			audio.currentTime = Math.max(0, audio.currentTime - 15);
			context.currentTime = audio.currentTime;
		},

		skipForward() {
			const context = getContext();
			if (context.isPlayingInterstitial) {
				return;
			}
			const audio = getAudio();
			if (!audio) {
				return;
			}
			audio.currentTime = Math.min(
				audio.duration || 0,
				audio.currentTime + 15
			);
			context.currentTime = audio.currentTime;
		},

		increaseSpeed() {
			const context = getContext();
			const audio = getAudio();
			const idx = SPEEDS.indexOf(context.playbackRate);
			if (idx < SPEEDS.length - 1) {
				context.playbackRate = SPEEDS[idx + 1];
				if (audio) {
					audio.playbackRate = context.playbackRate;
				}
			}
		},

		decreaseSpeed() {
			const context = getContext();
			const audio = getAudio();
			const idx = SPEEDS.indexOf(context.playbackRate);
			if (idx > 0) {
				context.playbackRate = SPEEDS[idx - 1];
				if (audio) {
					audio.playbackRate = context.playbackRate;
				}
			}
		},

		addToQueue() {
			if (!isQueueEnabled()) {
				return;
			}
			const ctx = getContext();
			const item = {
				audioUrl: ctx.audioUrl,
				postTitle: ctx.postTitle,
				postUrl: ctx.postUrl,
				postId: ctx.postId,
				duration: ctx.duration,
				playCountEndpoint: ctx.playCountEndpoint,
				interstitialAudioUrl: ctx.interstitialAudioUrl || '',
				interstitialDuration: ctx.interstitialDuration || '',
			};
			const alreadyQueued = state.queue.some(
				(q) => q.postId === item.postId
			);
			if (alreadyQueued) {
				return;
			}
			state.queue = [...state.queue, item];
			saveQueue(state.queue);

			state.queueAddedToast = `Added to queue`;
			setTimeout(() => {
				state.queueAddedToast = '';
			}, 2000);
		},

		removeFromQueue() {
			const ctx = getContext();
			const postId = ctx.item?.postId;
			if (postId === null || postId === undefined) {
				return;
			}
			state.queue = state.queue.filter((q) => q.postId !== postId);
			saveQueue(state.queue);
		},

		playFromQueue() {
			const ctx = getContext();
			const postId = ctx.item?.postId;
			if (postId === null || postId === undefined) {
				return;
			}
			const idx = state.queue.findIndex((q) => q.postId === postId);
			if (idx < 0) {
				return;
			}
			const item = state.queue[idx];
			state.queue = state.queue.filter((_, i) => i !== idx);
			saveQueue(state.queue);

			state.pendingAudio = {
				audioUrl: item.audioUrl,
				postTitle: item.postTitle,
				postUrl: item.postUrl,
				postId: item.postId,
				duration: item.duration,
				playCountEndpoint: item.playCountEndpoint,
				interstitialAudioUrl: item.interstitialAudioUrl || '',
				interstitialDuration: item.interstitialDuration || '',
			};
		},

		playFromLibrary() {
			const ctx = getContext();
			const item = ctx.item;
			if (!item) {
				return;
			}

			state.pendingAudio = {
				audioUrl: item.audioUrl,
				postTitle: item.postTitle,
				postUrl: item.postUrl,
				postId: parseInt(item.postId, 10),
				duration: item.duration,
				playCountEndpoint: `${restBase}/wp-json/prc-spoken-article/v1/play-count/${item.postId}`,
			};
		},

		fetchListeningHistory() {
			const headers = getUserHeaders();
			if (!headers) {
				return;
			}

			fetch(historyUrl, {
				method: 'GET',
				headers,
			})
				.then((r) => (r.ok ? r.json() : null))
				.then((data) => {
					const history = historyFromBody(data);
					if (!history) {
						return;
					}
					state.userLibrary = {
						...state.userLibrary,
						history,
					};
				})
				.catch(() => {});
		},

		toggleLibrary() {
			state.isLibraryOpen = !state.isLibraryOpen;
			const ctx = getContext();
			if (!ctx.isExpanded) {
				ctx.isExpanded = true;
			}
		},

		setLibraryTab() {
			const ctx = getContext();
			if (ctx.tabName) {
				state.libraryTab = ctx.tabName;
			}
		},

		clearHistory() {
			const headers = getUserHeaders();
			if (!headers) {
				return;
			}

			state.userLibrary = {
				...state.userLibrary,
				history: {},
			};

			listeningHistory.clear(headers);
		},
	},
	callbacks: {
		onInit() {
			if (restored) {
				return;
			}
			restored = true;

			const { ref } = getElement();
			setBlockRoot(ref);

			registerMediaSessionHandlers(ref);

			getAudio()?.addEventListener('pause', flushHistory);
			window.addEventListener('pagehide', flushHistory);
			document.addEventListener('visibilitychange', () => {
				if ('hidden' === document.visibilityState) {
					flushHistory();
				}
			});

			if (isQueueEnabled()) {
				state.queue = loadQueue();
			} else {
				state.libraryTab = 'saved';
			}

			if (consumeHotLinkParam()) {
				const article = findPermalinkArticleAudio();
				if (article) {
					state.pendingAudio = toPendingAudio(article);
					return;
				}
			}

			const saved = getSavedState();
			if (!saved || !saved.audioUrl) {
				return;
			}

			const ctx = getContext();
			ctx.audioUrl = saved.audioUrl;
			ctx.postTitle = saved.postTitle || '';
			ctx.postUrl = saved.postUrl || '';
			ctx.duration = saved.duration || '';
			ctx.postId = saved.postId || 0;
			ctx.playCountEndpoint = saved.playCountEndpoint || '';
			ctx.playbackRate = saved.playbackRate || 1;
			ctx.hasTrackedPlay = saved.hasTrackedPlay || false;
			ctx.hasAudio = true;

			const wasExpanded = saved.isExpanded || false;
			ctx.isExpanded = wasExpanded;

			loadAndPlay(
				ctx,
				saved.audioUrl,
				saved.currentTime || 0,
				saved.isPlaying
			);
		},

		/**
		 * Reactive watcher — fetches listening history once
		 * the user-accounts store reports a logged-in user.
		 * Saved articles are fetched and pushed in by the
		 * prc-user-accounts/saved-articles store.
		 */
		onAuthReady() {
			if (libraryFetched || !state.isUserLoggedIn) {
				return;
			}
			const headers = getUserHeaders();
			if (!headers) {
				return;
			}
			libraryFetched = true;
			actions.fetchListeningHistory();
		},

		/**
		 * Reactive watcher on the player block root.
		 * Fires whenever state.pendingAudio changes.
		 */
		onPendingAudio() {
			const pending = state.pendingAudio;
			if (!pending) {
				return;
			}

			const ctx = getContext();
			ctx.audioUrl = pending.audioUrl;
			ctx.postTitle = pending.postTitle;
			ctx.postUrl = pending.postUrl;
			ctx.postId = pending.postId;
			ctx.duration = pending.duration;
			ctx.playCountEndpoint = pending.playCountEndpoint;
			ctx.hasTrackedPlay = false;
			ctx.hasAudio = true;
			ctx.isReadyToPlay = false;

			pendingInterstitialAudioUrl = pending.interstitialAudioUrl || '';

			state.pendingAudio = null;

			loadAndPlay(ctx, pending.audioUrl, 0, true, {
				onPlay: () => trackPlay(ctx),
				onBlocked: () => {
					ctx.isReadyToPlay = true;
					ctx.isExpanded = true;
					saveState(ctx);
				},
			});
		},
	},
});
