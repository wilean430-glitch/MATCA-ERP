// This review intentionally cannot be activated by a production build or URL.
// Production activation requires its authenticated backend and a separate review.
export const denueReviewEnabled = import.meta.env.VITE_DENUE_REVIEW === 'true'
  && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
