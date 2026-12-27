/*
 * The Year recap's background track. The owner has not chosen one yet, so this is null and the
 * speaker button only remembers the shopper's choice. Put the track's address here (an MP3 in
 * the media library) and the player starts playing it when sound is on.
 */
export const RECAP_SOUND_URL: string | null = null

/** Where the shopper's choice is kept between visits ("on" or "off"; off by default). */
export const RECAP_SOUND_KEY = 'recap-sound'
