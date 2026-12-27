import { type ReactNode, memo, useEffect, useState } from 'react';
import { client } from '../api/client.ts';

export const FILL_STAGE = { position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' } as const;

interface ScreenshotProps {
  sessionId: string;
  file: string | null;
  /** Shown when the step has no screenshot. */
  emptyText?: string;
}

/** A stored screenshot. The previous one stays until the next has loaded, so stepping does not flash. */
export const Screenshot = memo(function Screenshot({ sessionId, file, emptyText }: ScreenshotProps) {
  const mockPicture = file ? client().picture?.(file) : null;
  const url = file && !client().picture ? client().artifactUrl(sessionId, file) : null;
  const { loadedUrl, isGone } = useLoadedImage(url);

  if (!file) return <StageNote>{emptyText ?? 'No screenshot for this step'}</StageNote>;
  if (mockPicture) return <>{mockPicture}</>;
  if (isGone) return <StageNote>This screenshot is no longer stored</StageNote>;
  if (!loadedUrl) return <div style={{ ...FILL_STAGE, background: '#121416' }} />;
  return <img src={loadedUrl} alt="" style={FILL_STAGE} />;
});

/** The last image that finished loading. */
function useLoadedImage(url: string | null) {
  const [image, setImage] = useState<{ loadedUrl: string | null; isGone: boolean }>({
    loadedUrl: null,
    isGone: false,
  });
  useEffect(() => {
    if (!url) return;
    let isCurrent = true;
    const showIfCurrent = (loaded: typeof image) => {
      if (isCurrent) setImage(loaded);
    };
    const element = new Image();
    element.src = url;
    element.decode().then(
      () => showIfCurrent({ loadedUrl: url, isGone: false }),
      () => showIfCurrent({ loadedUrl: null, isGone: true }),
    );
    return () => {
      isCurrent = false;
    };
  }, [url]);
  return image;
}

/** Text on an empty stage; the page is scaled, so the type is scaled back to stay readable. */
const StageNote = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      ...FILL_STAGE,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: '#8F9299',
      fontSize: 'calc(13px * var(--inv, 1))',
      textAlign: 'center',
      padding: '5%',
      overflowWrap: 'anywhere',
      whiteSpace: 'pre-line',
      background: '#121416',
    }}
  >
    {children}
  </div>
);
