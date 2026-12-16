import { SIGNUP } from './blocks-signup-styles'

/** Something a subscriber can ask to hear about, and the tag it stands for. */
export type EmailTopic = { label: string; tag: string }

type BlocksEmailTopicsProps = {
  heading: string
  topics: EmailTopic[]
}

/** The signup's topics: a question and a chip for each, ticked or not, sent with the address. */
export default function BlocksEmailTopics({ heading, topics }: BlocksEmailTopicsProps) {
  // Render logic
  return (
    <fieldset className={SIGNUP.topics}>
      {heading ? <legend className={SIGNUP.legend}>{heading}</legend> : null}
      {topics.map((t) => (
        <label key={`${t.tag}|${t.label}`} className={SIGNUP.topic}>
          <input type="checkbox" name="topics" value={t.tag} className={SIGNUP.tick} />
          <span className={SIGNUP.chip}>{t.label}</span>
        </label>
      ))}
    </fieldset>
  )
}
