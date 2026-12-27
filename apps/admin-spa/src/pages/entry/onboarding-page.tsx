import { useLoaderData } from '@tanstack/react-router'
import InviteOnlyCard from '@/components/onboarding/invite-only-card'
import OnboardingScreen from '@/components/onboarding/onboarding-screen'
import OnboardingWizard from '@/components/onboarding/onboarding-wizard'

/** The Next onboarding page's two outcomes, from `onboarding.start`. */
export default function OnboardingPage() {
  // Hooks
  const start = useLoaderData({ from: '/onboarding' })

  // Early returns
  if (start.allowed)
    return (
      <OnboardingWizard
        platformDomain={start.platformDomain}
        defaultName={start.name}
        resume={start.resume}
      />
    )

  // Render logic
  return (
    <OnboardingScreen>
      <InviteOnlyCard defaultEmail={start.email} />
    </OnboardingScreen>
  )
}
