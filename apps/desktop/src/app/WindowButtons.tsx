const windowButtonStyle = { width: 11, height: 11, borderRadius: '50%', background: 'var(--line2)' };
/** Stand-ins for the macOS window buttons, for pictures of the app in a browser. */
export const WindowButtons = () => (
  <span aria-hidden="true" style={{ display: 'flex', gap: 7, flex: 'none' }}>
    <i style={windowButtonStyle} />
    <i style={windowButtonStyle} />
    <i style={windowButtonStyle} />
  </span>
);
