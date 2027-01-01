import ChannelConnectPage from '@/components/apps/messages/channel-connect-page'
import WhatsappSignupCard from '@/components/apps/messages/whatsapp-signup-card'
import ConnectionCard from './connection-card'

/**
 * Apps → WhatsApp → Settings: the Connection card (number, display name, quality rating,
 * messaging limit, coexistence) above "Connect with Facebook" and the account fields.
 */
export default function WhatsappSettingsPage() {
  return (
    <ChannelConnectPage
      channelId="whatsapp"
      lead={
        <div className="flex flex-col gap-4">
          <ConnectionCard />
          <WhatsappSignupCard />
        </div>
      }
    />
  )
}
