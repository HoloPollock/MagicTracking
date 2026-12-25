import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type Router,
  type RouterHistory,
} from 'vue-router'
import type { FlagKey } from '../../shared/flags'
import LoggerPage from '../pages/LoggerPage.vue'
import LoginPage from '../pages/LoginPage.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** A public page with no app navigation. */
    bare?: boolean
    /** The document title before " · MagicTracking". */
    title?: string
    /** The primary nav item to mark current when this page isn't one itself. */
    nav?: string
    /** `/` or an old unprefixed path: the guard redirects it into a team (MULTI_TEAM §2). */
    landing?: boolean
    /** With this flag off, the guard shows "Page not found", or the Log after a team switch. */
    flag?: FlagKey
  }
}

// Never rendered: the guard sends a landing path on to a team, or App shows "Try again".
const landing = { component: { render: () => null }, meta: { landing: true } }

// The logger and login screens are the entry points, so they ship in the main
// bundle. Every other page is a separate chunk loaded on first visit.
const teamPages: RouteRecordRaw[] = [
  { path: '', name: 'logger', component: LoggerPage, meta: { title: 'Log a match' } },
  {
    path: 'results',
    name: 'results',
    component: () => import('../pages/ResultsPage.vue'),
    meta: { title: 'Results' },
  },
  {
    path: 'matches/:id',
    name: 'match',
    component: () => import('../pages/MatchPage.vue'),
    meta: { title: 'Match details', nav: 'results' },
  },
  {
    path: 'decks',
    name: 'decks',
    component: () => import('../pages/DecksPage.vue'),
    meta: { title: 'Decks' },
  },
  {
    path: 'team',
    name: 'team',
    component: () => import('../pages/TeamPage.vue'),
    meta: { title: 'Team' },
  },
  {
    path: 'seasons',
    name: 'seasons',
    component: () => import('../pages/SeasonsPage.vue'),
    meta: { title: 'Seasons', flag: 'seasons' },
  },
  {
    path: 'admin/archetypes',
    name: 'admin-archetypes',
    component: () => import('../pages/AdminArchetypesPage.vue'),
    meta: { title: 'Archetypes' },
  },
  {
    path: ':pathMatch(.*)*',
    name: 'team-not-found',
    component: () => import('../pages/NotFoundPage.vue'),
    meta: { title: 'Page not found' },
  },
]

export const routes: RouteRecordRaw[] = [
  { path: '/t/:teamId', children: teamPages },
  { path: '/', ...landing },
  ...['/log', '/results', '/matches/:id', '/decks', '/team', '/admin/archetypes'].map((path) => ({
    path,
    ...landing,
  })),
  { path: '/login', name: 'login', component: LoginPage, meta: { bare: true, title: 'Sign in' } },
  // The invite token rides in the fragment (/join#<token>), so it never reaches a request line,
  // a Referer, or server logs (#159). The old path form is dropped unread.
  {
    path: '/join',
    name: 'join',
    component: () => import('../pages/JoinPage.vue'),
    meta: { bare: true, title: 'Join your team' },
  },
  { path: '/join/:legacy(.*)', redirect: { name: 'join' } },
  // In the pre-access layout like /join, so it works from the switcher and with no team yet.
  {
    path: '/teams/new',
    name: 'create-team',
    component: () => import('../pages/CreateTeamPage.vue'),
    meta: { bare: true, title: 'Create a team' },
  },
  {
    path: '/access-required',
    name: 'access-required',
    component: () => import('../pages/AccessRequiredPage.vue'),
    meta: { bare: true, title: 'Team access needed' },
  },
  {
    path: '/privacy',
    name: 'privacy',
    component: () => import('../pages/PrivacyPage.vue'),
    meta: { bare: true, title: 'Privacy' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('../pages/NotFoundPage.vue'),
    meta: { bare: true, title: 'Page not found' },
  },
]

export function createAppRouter(history: RouterHistory = createWebHistory()): Router {
  return createRouter({ history, routes })
}
