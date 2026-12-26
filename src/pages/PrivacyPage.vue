<!-- Static and public (#268): no session, no /api/ request. Copy is the merged mockup's, verbatim except the date. -->
<script setup lang="ts">
import AuthLayout from '../components/AuthLayout.vue'
</script>

<template>
  <AuthLayout wide>
    <div class="mt-auth__intro">
      <h1 class="mt-page-title">Privacy</h1>
      <p>
        MagicTracking is a private match tracker for invited Magic: The Gathering teams, run by
        goodbyte. This page says what we keep about you, why, who can see it, how long we keep it,
        and how to have it deleted.
      </p>
      <!-- Change this date whenever the wording changes. -->
      <p class="mt-help">Last updated <time datetime="2026-12-26">26 Dec 2026</time></p>
    </div>

    <section class="pv-section" aria-labelledby="pv-store">
      <h2 id="pv-store">What we keep</h2>
      <ul>
        <li>
          <strong>Your name on this team.</strong> The name you choose when you join. You can change
          it at any time.
        </li>
        <li>
          <strong>Your decks and matches.</strong> The decks you save, and for each match: the date,
          the format, your deck and its archetype, the opponent's archetype (or Unknown), each
          game's result, and any note you add. If you mark your opponent as a teammate, the match
          also holds who they were. If you add details, a match also holds the platform, the play
          context (such as Testing or Tournament), and whether you were on the play or on the draw
          in game 1.
        </li>
        <li>
          <strong>Your place on the team.</strong> Your role (member, team sharer or admin) and any
          invite links you create.
        </li>
        <li>
          <strong>How you sign in.</strong> Whether you use Google or Discord, and the account ID it
          gives us, so we know it's you next time.
        </li>
        <li>
          <strong>A scrambled copy of your email.</strong> If Google or Discord shares a verified
          email, we keep only a one-way code made from it, never the address. If the same email
          later signs in with the other provider, we stop it from making a second account.
        </li>
        <li><strong>Your sign-in.</strong> A record that keeps you signed in on a device.</li>
        <li>
          <strong>Your last deck.</strong> The deck you last logged with, so the next match starts
          with it.
        </li>
        <li>
          <strong>Your team's seasons and timezone.</strong> If your team uses seasons: the name,
          format and dates an admin gives each one, and the team's timezone, which decides when a
          season's days start and end. An admin chooses the timezone. The form fills it in from
          their browser, and they can change it before saving.
        </li>
      </ul>
    </section>

    <section class="pv-section" aria-labelledby="pv-not">
      <h2 id="pv-not">What we don't keep</h2>
      <ul>
        <li>Your email address, real name or profile photo from Google or Discord.</li>
        <li>A password. Google or Discord handles that.</li>
        <li>Your IP address or browser details with your account.</li>
        <li>Advertising or analytics trackers. We don't sell your data.</li>
      </ul>
    </section>

    <section class="pv-section" aria-labelledby="pv-browser">
      <h2 id="pv-browser">In your browser</h2>
      <ul>
        <li>A cookie that keeps you signed in. No tracking cookies.</li>
        <li>
          When you sign in: a short-lived cookie that keeps the sign-in safe, and your choice of
          Google or Discord until you close the tab.
        </li>
        <li>
          While you join a team: a short-lived cookie with your invite, and the team's name until
          you join or close the tab.
        </li>
        <li>The last team you opened, so the app opens there next time.</li>
        <li>The last deck you used, so the next match is quicker to log.</li>
        <li>
          The platform and play context of your last match, if you set them. They fill in the next
          match you log within 12 hours.
        </li>
      </ul>
      <p>
        Signing out removes your sign-in and the remembered team, deck, platform and play context
        from this browser.
      </p>
    </section>

    <section class="pv-section" aria-labelledby="pv-why">
      <h2 id="pv-why">Why</h2>
      <p>
        Only to run your team's tracker: to know who you are when you sign in, to show your team its
        matches and results, and to keep everyone else out.
      </p>
    </section>

    <section class="pv-section" aria-labelledby="pv-who">
      <h2 id="pv-who">Who can see it</h2>
      <ul>
        <li>
          <strong>Your team.</strong> Everyone on your team can see your name, decks, matches, notes
          and results, and the team's seasons and timezone. Only you can change your own matches and
          decks. Only admins can change seasons and the timezone.
        </li>
        <li>
          <strong>Nobody outside your team.</strong> Other teams and people without an invite can't
          see anything.
        </li>
        <li>
          <strong>The people who run MagicTracking</strong> can reach the database to keep the app
          working and to handle deletion requests.
        </li>
        <li>
          <strong>The services we use:</strong> Vercel runs the app, Neon stores the database, and
          Google or Discord signs you in.
        </li>
        <li>
          <strong>Where it's stored:</strong> Vercel and Neon keep it in the United States, so US
          law applies to it there.
        </li>
      </ul>
    </section>

    <section class="pv-section" aria-labelledby="pv-long">
      <h2 id="pv-long">How long we keep it</h2>
      <ul>
        <li>
          <strong>Your name, decks, matches and notes:</strong> while your team uses MagicTracking,
          or until you ask us to delete your account. If an admin removes you from a team, your
          matches stay in the team's results under your name, marked as a former member.
        </li>
        <li>
          <strong>Your team's seasons and timezone:</strong> while your team uses MagicTracking. An
          admin can change them, or delete a season, at any time. They stay if the admin who set
          them leaves or deletes their account.
        </li>
        <li>
          <strong>Sign-ins:</strong> 7 days, renewed while you use the app. Expired sign-ins are
          deleted.
        </li>
        <li><strong>Invite links:</strong> deleted 30 days after they expire or are revoked.</li>
        <li>
          <strong>Match saves:</strong> we keep a copy of each save, without its note, for up to 2
          days, so a save that's sent twice is only logged once.
        </li>
        <li>
          <strong>Technical logs:</strong> Vercel keeps logs of requests to the app, which can
          include your IP address and browser, for fixing problems, for up to 30 days. Our own logs
          record errors and slow requests, not who made them.
        </li>
        <li><strong>Backups:</strong> the database keeps a restore history for 7 days.</li>
      </ul>
    </section>

    <section class="pv-section" aria-labelledby="pv-copy">
      <h2 id="pv-copy">Getting a copy or fixing it</h2>
      <p>
        You can change your name, decks and matches yourself in the app. For a copy of everything we
        keep about you, or to fix something you can't change, ask quinn@goodbyte.ca.
      </p>
    </section>

    <section class="pv-section" aria-labelledby="pv-delete">
      <h2 id="pv-delete">Deleting your account</h2>
      <p>Ask quinn@goodbyte.ca to delete your account. We will:</p>
      <ul>
        <li>delete how you sign in, the scrambled email, and your sign-ins;</li>
        <li>remove you from every team and show your name as “Former member”;</li>
        <li>cancel any invite links you made;</li>
        <li>keep your decks, matches and notes, so your teammates' results still add up.</li>
      </ul>
      <p>
        Want a match or its note gone too? Delete or edit your own matches in the app before you
        ask. If you're your team's only admin, make someone else an admin first. Copies in the
        restore history are gone within 7 days. If you sign in again later, you start with no team
        and need a new invite.
      </p>
    </section>

    <section class="pv-section" aria-labelledby="pv-changes">
      <h2 id="pv-changes">Changes and questions</h2>
      <p>
        If what we keep changes, we'll update this page and its date. Questions? Ask
        quinn@goodbyte.ca.
      </p>
    </section>

    <RouterLink class="mt-button mt-button--tertiary pv-back" :to="{ name: 'login' }"
      ><svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg
      >Back to sign in</RouterLink
    >
  </AuthLayout>
</template>

<style scoped>
.pv-section {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
}
.pv-section :is(h2, p, ul) {
  margin: 0;
}
.pv-section h2 {
  font-size: var(--mt-text-lg);
  font-weight: var(--mt-weight-semibold);
  line-height: var(--mt-leading-tight);
}
.pv-section ul {
  padding-left: var(--mt-space-5);
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.pv-section strong {
  font-weight: var(--mt-weight-semibold);
}
.pv-back {
  align-self: flex-start;
  padding-left: 0;
}
</style>
