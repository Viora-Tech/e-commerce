export { videoLinkId } from '@commerce/blocks/video-url'

/** A video's length as it is written beside its title: 102 is "1:42", 3661 is "1:01:01". */
export function videoLength(seconds: number): string {
  const whole = Math.round(seconds)
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  return hours ? `${hours}:${two(minutes)}:${two(whole % 60)}` : `${minutes}:${two(whole % 60)}`
}
