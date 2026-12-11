/**
 * WordPress Dependencies
 */
import { __ } from '@wordpress/i18n';
import { useSelect } from '@wordpress/data';
import { useState } from '@wordpress/element';
import { useCopyToClipboard } from '@wordpress/compose';
import { store as editorStore } from '@wordpress/editor';
import { Button, TextControl } from '@wordpress/components';

/**
 * Internal Dependencies
 */
import { buildHotLink } from '../shared/hot-link';

export default function HotLinkField() {
	const { permalink, isPublished } = useSelect((select) => {
		const editor = select(editorStore) as {
			getPermalink: () => string | null;
			isCurrentPostPublished: () => boolean;
		};
		return {
			permalink: editor.getPermalink(),
			isPublished: editor.isCurrentPostPublished(),
		};
	}, []);
	const [copied, setCopied] = useState(false);

	const hotLink = permalink && isPublished ? buildHotLink(permalink) : '';
	const copyRef = useCopyToClipboard(hotLink, () => {
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	});

	if (!hotLink) {
		return null;
	}

	return (
		<div style={{ width: '100%' }}>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={__('Hot link', 'prc-spoken-article')}
				help={__(
					'Opens this article and starts the spoken article audio.',
					'prc-spoken-article'
				)}
				value={hotLink}
				readOnly
			/>
			<Button
				variant="secondary"
				size="small"
				ref={copyRef}
				style={{ marginTop: 8 }}
			>
				{copied
					? __('Copied', 'prc-spoken-article')
					: __('Copy hot link', 'prc-spoken-article')}
			</Button>
		</div>
	);
}
