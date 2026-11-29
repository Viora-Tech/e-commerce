/** The app id (stable forever) and its job names. */
export const SOCIAL_ID = 'social'

export const SOCIAL_JOBS = {
  /** Publish one target (one post to one account). Data: `{ targetId }`. */
  publish: 'publish',
  /** Make the 4:5 or 1:1 JPEG copy of one post's pictures. Data: `{ postId }`. */
  prepareImage: 'prepareImage',
  /** Write an automatic post's captions (AI or template) and release it. Data: `{ postId }`. */
  caption: 'caption',
} as const
