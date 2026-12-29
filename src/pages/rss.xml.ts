import { issues } from '../lib/publication'
import { rss, textResponse } from '../lib/feeds'

export const GET = async () => textResponse(rss(await issues()), 'application/rss+xml')
