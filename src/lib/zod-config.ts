import { z } from 'zod'

/**
 * Zod probes `new Function` when it builds object schemas; under the strict CSP the browser reports
 * that probe as a violation even though Zod catches it (#240). Jitless skips the probe. Imported
 * first by main.ts, so it runs before any schema module is evaluated.
 */
z.config({ jitless: true })
