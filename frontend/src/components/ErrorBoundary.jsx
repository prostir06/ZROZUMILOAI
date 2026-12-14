import React from 'react';

function isChunkLoadError(error) {
  if (!error) return false;
  const name = error.name || '';
  const message = error.message || '';
  return (
    name === 'ChunkLoadError'
    || message.includes('ChunkLoadError')
    || message.includes('Loading chunk')
    || message.includes('Failed to fetch dynamically imported module')
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Uncaught error in ErrorBoundary:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="page" role="alert">
          <div className="card" style={{ maxWidth: '480px', margin: '48px auto', textAlign: 'center' }}>
            <h2 style={{ marginBottom: '12px' }}>
              {this.state.isChunkError
                ? 'Додаток було оновлено'
                : 'Щось пішло не так'}
            </h2>
            <p style={{ marginBottom: '24px', opacity: 0.85 }}>
              {this.state.isChunkError
                ? 'Не вдалося завантажити частину сторінки. Будь ласка, оновіть сторінку, щоб отримати актуальну версію.'
                : 'Виникла непередбачена помилка під час відображення сторінки.'}
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn--primary"
                onClick={this.handleReload}
              >
                Оновити сторінку
              </button>
              <a
                href="/"
                className="btn btn--ghost"
              >
                Повернутися на головну
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
