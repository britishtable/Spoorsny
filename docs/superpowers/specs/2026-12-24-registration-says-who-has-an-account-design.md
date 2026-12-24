# Registration that doesn't say who has an account

Status: a design. Nothing here is built.

## What happens today

`POST /api/v1/auth/register` answers 201 with a session for a new address, and 409 "An account with this email
already exists" for one that has an account (`ProblemHandlers.dataIntegrity`). Anyone can therefore test an
address. The limit of 10 an hour per client address slows one person down; it doesn't stop someone with many
addresses, or someone who only wants to know about one person.

The other doors are already quiet. Sign-in answers the same for a wrong password and an unknown address, and
takes about as long. "Forgot password" answers 204 either way, though it takes longer for an address that has
an account, because the email is sent before the answer.

## Why the small fix doesn't work

The small fix is to answer 201 or 202 either way and email the owner. Three things stand in its way:

1. **The answer is a session.** The app is signed in the moment it registers (`session.ts`, `register`) and
   starts syncing. There is no session to hand out for an address that is someone else's account, so an equal
   answer means no session for anyone. Every installed copy of the app expects the session, and would fail to
   register the day the server changed.
2. **Sign-in gives the answer away instead.** After registering with a password, whoever asked can sign in with
   it: it works for a new address and fails for a taken one. So sign-in has to refuse an unverified account too,
   with the same words as a wrong password. Today an unverified account can sign in, record and sync.
3. **The emailed link needs a session.** `EmailVerificationService.confirm` only accepts the signed-in account
   the link was sent for, on purpose: the owner of an address must not confirm an account a stranger prepared.
   With no session before the link, that rule has to be replaced, not dropped.

So it changes the contract, the released app, and when an account first works.

## The design

**Register asks, and the link creates the account.**

1. `POST /api/v1/auth/registration {email}` answers 204 always. No name or password is sent yet.
   - New address: email a link, good for a day, once: "Finish making your Spoorsny account".
   - Address with an account: email "Someone tried to make a Spoorsny account with this address. You already
     have one. Sign in, or use Forgot password." No link that does anything.
   - At most one email a minute and five an hour for each address, counted whether or not it has an account.
   - The email goes out after the answer, on another thread, so the time taken says nothing. "Forgot password"
     should send the same way.
2. `POST /api/v1/auth/registration/confirm {token, password, displayName}` makes the account, already verified,
   and answers with a session. The link opens a page on spoorsny.app (or the app) that asks for the name and the
   password. A spent or expired link is a 400 in the same words as the reset link's.
3. The old `POST /register` stays until few old copies of the app are left, then answers 410 with "Update
   Spoorsny to make an account".

Asking for the name and password after the link settles the third problem: whoever chose the password is whoever
opened the mailbox, so a stranger can't prepare an account at all. New accounts would no longer need
`ClaimedAccount` or the "confirm your email" note. Both stay for accounts made before.

**What it needs**

- One table, `registration (id, email, token_hash, expires_at, created_at)`, so a migration.
- The Account page: "Create account" asks for the email alone, then says "Check your email. If this address is
  new to Spoorsny, there's a link to finish." A new page like `/reset-password` for the second step.
- The tests that register through the API to get a user (20 server test classes) need a helper that reads the
  link from the recording mailer.
- The privacy page: an address that was asked for is kept for a day.

**What it costs**

- Nobody can have an account without reading an email first. On a trailhead with a weak signal that is a real
  loss. Recording and the hike log work without an account, so nothing is lost but sync.
- If Resend is down, nobody can register. Today they can.

## What still leaks

Until `/register` is gone, it leaks as it does now. Signing in with Google says nothing about anyone else's
address.

## Recommendation

Build it with the next change to the sign-in screens, server first, then the app, then retire `/register`. Until
then the leak is one address at a time, 10 an hour from each client. If that is thought too much before then,
the one thing that can be done alone is a second limit for each address asked about (3 an hour, say). It stops
repeats, not a first question.
