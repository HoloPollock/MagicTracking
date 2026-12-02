import { createApp, h } from "vue";
import { createRouter, createWebHistory, RouterView, useRoute } from "vue-router";

const Home = { render: () => h("p", "home") };
const Match = {
  setup() {
    const route = useRoute();
    return () => h("p", { id: "match" }, `match ${String(route.params.id)}`);
  },
};

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: Home },
    { path: "/matches/:id", component: Match },
  ],
});

createApp({ render: () => h("main", [h("h1", "MagicTracking spike shell"), h(RouterView)]) })
  .use(router)
  .mount("#app");
