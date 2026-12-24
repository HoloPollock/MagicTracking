import { H3Event } from 'nitro/h3'
import { expect, it } from 'vitest'
import { requireViewer } from '../../../../server/utils/viewer'

it('refuses a request whose membership the team-path middleware did not check (#637)', async () => {
  const event = new H3Event(new Request('http://localhost/api/v1/teams/x/decks'))
  await expect(requireViewer(event)).rejects.toThrow('team-path middleware')
})
