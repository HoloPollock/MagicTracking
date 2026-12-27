// First, for the unbundled dev server; in the build, its import from lib/api.ts places it (#240).
import './lib/zod-config'
import { createApp } from 'vue'
import '../design/tokens.css'
import './assets/base.css'
import '../design/components.css'
import './assets/auth-layout.css'
import './assets/match.css'
import './assets/sheet.css'
import App from './App.vue'
import { createAppRouter } from './router'
import { installSessionGuards } from './router/guards'

const router = createAppRouter()
installSessionGuards(router)
const app = createApp(App)
app.use(router)
// Mount at once: App shows the loading state until the first navigation and the bootstrap settle.
app.mount('#app')
