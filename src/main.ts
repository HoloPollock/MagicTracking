import { createApp } from 'vue'
import '../design/tokens.css'
import App from './App.vue'
import { createAppRouter } from './router'

const router = createAppRouter()
const app = createApp(App)
app.use(router)
// Mount after the first navigation so bare pages (login, join) never flash the app navigation;
// mount even if it fails so the user is not left on a blank page.
router.isReady().finally(() => app.mount('#app'))
