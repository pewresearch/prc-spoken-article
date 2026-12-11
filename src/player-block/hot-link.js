export const HOT_LINK_PARAM = 'playSpokenArticle';

const TRIGGER_SELECTOR =
	'.wp-block-prc-spoken-article-player-trigger[data-wp-context]';

function normalizePath(pathname) {
	return pathname.replace(/\/+$/, '') || '/';
}

/**
 * Reads the hot link param and removes it from the address bar so a reload or
 * a copied URL does not start playback again.
 *
 * @return {boolean} Whether the page was opened with `?playSpokenArticle=true`.
 */
export function consumeHotLinkParam() {
	const url = new URL(window.location.href);
	if (!url.searchParams.has(HOT_LINK_PARAM)) {
		return false;
	}

	const requested = url.searchParams.get(HOT_LINK_PARAM) === 'true';
	url.searchParams.delete(HOT_LINK_PARAM);
	window.history.replaceState(window.history.state, '', url.toString());
	return requested;
}

/**
 * Finds the audio of the article this page is the permalink of. The player
 * lives in the footer and has no post context, so the data comes from the
 * trigger block the server rendered for the article.
 *
 * @return {Object|null} The trigger context, or null when the page has no spoken audio.
 */
export function findPermalinkArticleAudio() {
	const here = normalizePath(window.location.pathname);

	for (const trigger of document.querySelectorAll(TRIGGER_SELECTOR)) {
		let context;
		try {
			context = JSON.parse(trigger.getAttribute('data-wp-context'));
		} catch {
			continue;
		}
		if (!context?.audioUrl || !context.postUrl) {
			continue;
		}
		const articlePath = new URL(context.postUrl, window.location.href)
			.pathname;
		if (normalizePath(articlePath) === here) {
			return context;
		}
	}

	return null;
}
