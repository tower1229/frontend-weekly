import { absolute } from '../lib/seo'
import { textResponse } from '../lib/feeds'
export const GET = () => textResponse('User-agent: *\nAllow: /\n\nSitemap: ' + absolute('/sitemap.xml') + '\n')
