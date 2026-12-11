/**
 * WordPress Dependencies
 */
import { addQueryArgs } from '@wordpress/url';

export const HOT_LINK_PARAM = 'playSpokenArticle';

/**
 * Article permalink that opens the spoken article player and starts playback.
 *
 * @param permalink Article permalink.
 */
export function buildHotLink(permalink: string): string {
	return addQueryArgs(permalink, { [HOT_LINK_PARAM]: 'true' });
}
