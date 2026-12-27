type RecapHourRingProps = {
  /** Orders per hour of the day, 0 to 23. */
  hours: number[]
  hour: number
  /** The bucket's short name ("Night owl"); its last word in light violet. */
  badge: string
  label: string
}

/** Where hour `h` sits on the ring, midnight at the top, as left/top percentages. */
function spot(h: number): { left: string; top: string } {
  const a = (h / 24) * 2 * Math.PI - Math.PI / 2
  return { left: `${50 + 46 * Math.cos(a)}%`, top: `${50 + 46 * Math.sin(a)}%` }
}

/**
 * The hour slide's clock (Figma 7b "Hour"): 24 keys in a ring, violet where orders came in, cyan
 * for the hour most did, the bucket's name in the middle.
 */
export default function RecapHourRing({ hours, hour, badge, label }: RecapHourRingProps) {
  const words = badge.split(' ')
  const tail = words.length > 1 ? words.pop() : null
  return (
    <div role="img" aria-label={label} className="relative aspect-square w-[16rem] lg:w-[24rem]">
      {hours.map((n, h) => {
        const now = h === hour
        return (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: the 24 hours of a day never move.
            key={h}
            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-[0.25rem] ${now ? 'size-[1.25rem] bg-recap-cyan lg:size-[1.75rem]' : n > 0 ? 'size-[1.125rem] bg-recap-violet lg:size-[1.5rem]' : 'size-[0.75rem] bg-recap-key lg:size-[1rem]'}`}
            style={spot(h)}
          />
        )
      })}
      <p className="absolute inset-0 flex flex-col items-center justify-center text-center font-recap-display text-[2rem] font-black italic uppercase leading-[1.05] text-recap-text lg:text-[3rem]">
        <span>{words.join(' ')}</span>
        {tail ? <span className="text-recap-lilac">{tail}</span> : null}
      </p>
    </div>
  )
}
