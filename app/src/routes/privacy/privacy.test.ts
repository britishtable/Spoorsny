import { render, screen } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import Page from './+page.svelte';

describe('privacy policy', () => {
	it('names who is responsible and how to reach them', () => {
		render(Page);
		expect(screen.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeTruthy();
		expect(screen.getAllByText(/Student Trove/).length).toBeGreaterThan(0);
		const mail = screen.getAllByRole('link', { name: 'developer@studenttrove.co.za' })[0];
		expect(mail.getAttribute('href')).toBe('mailto:developer@studenttrove.co.za');
	});

	it('says what is public, where data is kept, and how to delete and complain', () => {
		const { container } = render(Page);
		const text = container.textContent ?? '';
		expect(text).toMatch(/Former member/);
		expect(text).toMatch(/Frankfurt/);
		expect(text).toMatch(/Delete account/);
		expect(text).toMatch(/Information Regulator/);
		expect(screen.getByRole('link', { name: /account page/i }).getAttribute('href')).toMatch(/\/account$/);
	});
	it("covers the places you've been: how they are ticked, who sees them, and that they go with the account", () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain("The places you've been. When you end a hike with a line, we tick the described places its line passes within about 50 metres (100 for peaks and viewpoints). You can also tick a place yourself, with a date, a few words and photos, and remove any tick. Your ticks are kept with your account. For now only you can see them and the photos you add to them: a friend who opens your hike isn't told which places it ticked. If friends are ever to see the places you've been, this page will say so before that happens.");
		expect(text).toContain("The places you've been are kept with your account, and only you can see them.");
		expect(text).toMatch(/Your account, every hike and route to follow saved to it, your profile picture and the places you've ticked are removed/);
	});
	it('covers profiles and profile pictures, and still says only you see your places', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('Your profile picture, if you add one. The app makes a small square copy on your phone or in your browser, without the location and camera details the original carries, and only that copy is uploaded.');
		expect(text).toContain("Any signed-in member who has confirmed their email address and reaches your profile (from a search, if you've switched that on, a friend request you sent them, or a hike you've shared with Everyone) sees your display name, your picture, and the hikes you've shared with Everyone, with figures added up from those alone. Your friends also see what you've shared with Friends.");
		expect(text).toContain("Nobody who isn't signed in sees a profile.");
		expect(text).toContain("Links to your picture and photos. The app shows them to someone else through a link made for that person. It works for up to an hour, for anyone who has it. It doesn't hold your name or say when you added the picture or photo, and it stops working at once if you change or remove what it shows, if you stop sharing the photo's hike with that person, or if either of you blocks the other. A copy already on someone's phone or in their browser may stay there.");
		expect(text).toContain('or remove a profile picture that does');
		expect(text).toContain('For now only you can see them');
		expect(text).toContain("on your hikes, and beside what you say on a friend's hike.");
		expect(text).toContain('"Export photos", which saves your photos and your profile picture');
		expect(text).toContain('25 December 2026: Friends can say well done on the hikes you share with them and comment on them, and you can on theirs. You have a profile, and can add a picture to it. You are told when someone comments after you on a friend\'s hike, and when a friend request of yours is accepted.');
	});
	it('says each hike is shared as you choose, Friends by default, and your notes stay private', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/Each hike is shared as you choose: "Just me", "Friends" \(the default for new hikes\) or "Everyone"/);
		expect(text).toMatch(/Your notes are always private/);
		expect(text).not.toMatch(/These are private to you/);
		expect(text).not.toMatch(/your hike log and your private notes are never shown/);
	});
	it('covers friends, name search, invite links, blocking and reporting', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(screen.getByRole('heading', { level: 2, name: 'Friends, search and invite links' })).toBeTruthy();
		expect(screen.getByRole('heading', { level: 2, name: 'Blocking and reporting' })).toBeTruthy();
		expect(text).toMatch(/It starts off/);
		expect(text).toMatch(/Declining is silent/);
		expect(text).toMatch(/stops working after 7 days or when you reset it/);
		expect(text).toMatch(/The person you report isn't told who reported them/);
		expect(text).toMatch(/Your friends can see your display name/);
		expect(text).toMatch(/Deleting your account also removes your friendships, requests, blocks and invite links/);
		expect(text).toMatch(/kept on your phone or browser/);
		expect(text).toMatch(/No email addresses are included\./);
		expect(text).toMatch(/keeps the link for up to an hour/);
		expect(text).toMatch(/are no longer linked to you/);
		expect(text).toMatch(/Reports are the exception/);
	});
	it('says a block hides their reviews from you, not that it hides you from them', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/neither of you can find the other, and you stop seeing their reviews/);
		expect(text).not.toMatch(/find or see the other/);
	});
	it('without an account, names everything our servers are asked for, not crash reports alone', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		const section = text.slice(text.indexOf('Without an account'), text.indexOf('When the app or website hits an error'));
		expect(section).not.toMatch(/only thing/);
		expect(section).toContain('The maps come from tiles.spoorsny.app');
		expect(section).toContain('the middle of the region you are viewing, or the top of a route you open');
		expect(section).toContain("When you open a route's page, our server is asked for what other hikers have posted about that route.");
		expect(section).toContain('a crash report is sent, unless you turn that off');
		expect(text).toContain('"Without an account" now lists everything the app and the website ask our servers for; it used to name only crash reports');
		expect(text).toContain('Our server reports its own errors to Sentry too');
		expect(text).toContain('Nothing about the request that caused it is sent');
	});
	it('lists friends among what needs an account', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/You can use everything except syncing, friends, reviews and reports without an account/);
	});
	it('says an invite link makes friends only when the person who opens it agrees', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/An invite link makes anyone who opens it and agrees your friend at once/);
	});
	it('says what crash reports carry, where they go and how to turn them off', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(screen.getByRole('heading', { level: 2, name: 'Crash reports' })).toBeTruthy();
		expect(text).toMatch(/Sentry/);
		expect(text).toMatch(/Google Play/);
		expect(text).toMatch(/Settings.{0,40}"Send crash reports"/);
		expect(text).toMatch(/we strip out positions, hike and route lines, notes, .{0,80}before sending/);
		expect(text).toMatch(/the app version if it came from the app/);
		expect(text).toMatch(/details of the phone such as .{0,120}storage.{0,80}time zone/);
		expect(text).toMatch(/a trail of recent app and phone events/);
		expect(text).toMatch(/send anything just because you open or use the app/);
		expect(text).toMatch(/keeps them for 30 days/);
		expect(text).toMatch(/Usage & diagnostics/);
		expect(text).not.toMatch(/then nothing about you is sent to us/);
	});

	it('says what friends see of a hike, and what is left off when the ends are hidden', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain("Your friends can see your display name, and the hikes you've ended and shared with Friends or Everyone: the route or title, the day, the distance, climb and time, your description, your review, your photos and where on the line each was taken, and the line itself. A hike you logged by hand is marked so. With no line it has no distance, climb, time or line of its own: if it was on one of our routes, they see the route's line instead.");
		expect(text).toContain('When "Hide where it starts and ends" is on for a hike (it is off unless you turn it on), at least 300 metres around where the line starts and ends is left off the line they see. The hidden area is not centred on the spot, and it stays the same for every hike you start or end there, so that where the line stops doesn\'t show exactly where you were. A photo taken inside it is shown without its place, and the distance and climb they see are for the part of the line that is shown. The time they see is the whole hike\'s, from start to finish. While it is off for a hike, the people you share that hike with see exactly where it starts and ends.');
		expect(text).toContain('We keep each hidden area with your account, and the spot it was made for, which nobody else is shown. We forget the spot when you delete the last line that uses it, or move that line\'s start or end away from it, and the area when you delete your account.');
		expect(text).toContain("They never see your notes, a hike you haven't ended, one logged for a day still to come, where you are now, the times you set out and got back, or a hike set to Just me.");
		expect(text).toContain('with at least 300 metres around where it starts and ends left off, if you turn that on');
		expect(text).toContain('The description is the part other people read. Your notes on a hike and your notes on a route are never shown to anyone.');
		expect(text).toContain('A photo is shown to the people who can see its hike.');
		expect(text).toContain('If you report a person, a review, a hike, a photo or a comment, we receive what you reported');
		expect(text).not.toContain('200 metres');
		expect(text).not.toContain('about 300 metres');
		expect(text).not.toContain('From a later update');
		// Only the places you've been are still yours alone: hikes and their photos no longer are.
		const others = [...container.querySelectorAll('li')].map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
			.filter((t) => !t.startsWith("The places you've been."));
		expect(others.filter((t) => /For now only you can see them|this page will say so before that happens/.test(t))).toEqual([]);
	});
	it('covers reactions and comments: who can add, who can read, what is removed', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(screen.getByRole('heading', { level: 2, name: 'Reactions and comments' })).toBeTruthy();
		expect(text).toContain("Your friends can say well done on a hike you've shared and comment on it, and you can on theirs. Only you and your friends can read what was said on your hikes, under each person's display name and picture, even if a hike is shared with Everyone. They see the day a comment was written, not the time. No other member is told that anything was said. If you've commented on a friend's hike, the app tells you when someone comments after you, for as long as you can read what is said there.");
		expect(text).toContain('delete any comment on your own hike');
		expect(text).toContain("If a comment is reported, we keep a copy of it as it was, even if it's changed or deleted, until we've dealt with the report or one of the two accounts is deleted.");
		expect(text).toContain("what each of you said on the other's hikes is removed for good");
		expect(text).toContain('Deleting your account also removes your friendships, requests, blocks and invite links, your comments and reactions, and those on your hikes.');
		expect(text).toContain("The comments you write and the hikes you've said well done on, and when. We also keep when you last looked at what was said on a hike, and at the news that a friend request was accepted, so that nothing is shown to you as new twice.");
		expect(text).toContain('Your friends, which of you asked, the friend requests');
		expect(text).toContain('If you accept, the person who asked is told. Declining is silent.');
	});
	it('says hikes logged by hand are shared as chosen, and that the earlier ones wait for their owner', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('Hikes logged by hand used to be shown to nobody else, whatever was chosen: one logged then, or in an older version of the app, stays yours alone until you choose again.');
		expect(text).toContain('26 December 2026: A hike you log by hand is shown to the people you share it with, like any other. Those logged by hand before this stay yours alone until you choose who sees them.');
	});
	it('dates the change that let friends see hikes', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('Last updated 1 January 2027');
		expect(text).toContain('24 December 2026: Friends can now see the hikes you share with them.');
	});

	it('says that the website counts visits, how, and that the app does not', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('There are no adverts and no tracking. The website counts visits with Cloudflare Web Analytics, which uses no cookies and does not follow you between sites or visits; the Android app does not.');
		expect(text).toContain('28 December 2026: The website now counts visits, without cookies.');
		expect(text).not.toContain('no analytics');
	});

	it('says that a picture of the map of a hike is kept, what it shows, and when it goes', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('A picture of the map of each hike with a line, showing only the line that the people you share the hike with can see; it is kept where your lines are kept, replaced when you change what they can see, and deleted with the hike or your account.');
		expect(text).toContain('28 December 2026: We now keep a picture of the map of each hike with a line.');
	});

	it('says that a recording is kept as part of its hike, and routes to follow as a list of their own', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('A recording is kept as the line of its hike, or with your routes to follow if it has no hike. Routes to follow are a list of their own.');
		expect(text).toContain('Only you can see your routes to follow.');
		expect(text).toContain("Once you're signed in and have confirmed your email address, both are kept with your account, so a new phone gets them back.");
		expect(text).toContain('Hikes with their lines, unsaved recordings, routes to follow, route notes and settings are kept on your device only.');
		expect(text).toContain("31 December 2026: A recording is now kept as part of its hike, and routes to follow are a list of their own. Who can see them hasn't changed.");
		expect(text).toContain('29 December 2026: "Hide where it starts and ends" is now off for a new hike');
	});
	it('says what is kept of a recording whose start or end was moved, and who can get it', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toContain('You can move where a hike starts and ends. The rest of the recording is kept on your account, and only you can get it.');
		expect(text).toContain('If you have moved where a hike starts or ends, the line, distance, climb and time they see are of the part between. A photo taken outside that part is still shown. Its place is shown only if it was taken within about 100 metres or 10 minutes of that part. Friends are never shown when a photo was taken.');
		expect(text).toContain('all of each recording, with where you moved its start or end');
		expect(text).toContain("1 January 2027: You can now move where a hike starts and ends. The rest of its recording is kept on your device, and on your account if you're signed in, and only you can get it.");
	});

	it('says how photos are kept, and who sees them', () => {
		const { container } = render(Page);
		const text = (container.textContent ?? '').replace(/\s+/g, ' ');
		expect(text).toMatch(/only that copy is uploaded/);
		// What is kept with each photo, and that the device's copies are the device's.
		expect(text).toMatch(/the time it was taken, its description, its pin/);
		expect(text).toMatch(/copies on your phone or in your browser stay there until you delete them there/);
		expect(text.indexOf('Your photos.')).toBeGreaterThan(text.indexOf('The lines of your hikes, and your routes to follow.'));
	});
	it('says what a Premium subscription keeps, and what each company that handles it is told', () => {
		const { container } = render(Page);
		const text = container.textContent!.replace(/\s+/g, ' ');
		expect(container.querySelector('#premium')).toBeTruthy();
		expect(text).toContain("If you have it, or have had it, we keep which plan it is, whether it's running, its dates, whether you've had a free week, and Google Play's order number.");
		expect(text).toContain('We never see your card or bank details.');
		expect(text).toContain('Google Play takes the payment and holds your payment details');
		expect(text).toContain("RevenueCat, in the United States, confirms your purchases with Google for us and acts on our instructions.");
		expect(text).toContain("The app contacts it when you're signed in and open the Premium page while Premium is on sale to you, and when you buy or restore a subscription. After that it may contact it again for as long as the app stays open, and, if a purchase was left unfinished, each time the app starts for up to four days.");
		expect(text).toContain("It receives your account's id, which is a random number; what you bought and when; your phone's make, model, language and country; its system version and the app's version; and, like any service, your internet address. It never receives your name or email address.");
		expect(text).toContain('If your email address is confirmed, we write to you about two days before a free week ends, and when you delete your account while a subscription is set to renew.');
		expect(text).toContain("When you delete your account, we have a subscription that would renew cancelled at Google Play, then have RevenueCat delete what it holds about you. If either doesn't work the first time, we try again each day until it does.");
		expect(text).toContain("When any account is deleted, even one that never had Premium, our server asks RevenueCat whether it has a subscription, so that we can cancel it. We send only the account's id, the random number, and RevenueCat's record of that id is then deleted.");
		expect(text).toContain("If you delete your account in the app, and the app had contacted RevenueCat since you last started it, the app then replaces your id there with a new random one. RevenueCat keeps a record of the new id, with the same details of your phone, but nothing in it links it to your account.");
		expect(text).toContain("We use it only to carry out the subscription you ask for, and to make sure that no subscription goes on charging after an account is deleted.");
		expect(text).toContain('So are the records of a Premium subscription, without your name or email address, for as long as tax law requires.');
		expect(text).toContain('or write to you about your Premium, Resend delivers');
		expect(text).toContain("26 December 2026: A hike you log by hand is shown to the people you share it with, like any other. Those logged by hand before this stay yours alone until you choose who sees them. This page now says what is kept, and who handles it, if you subscribe to Premium in the Android app. Premium isn't on sale yet.");
		expect(text.match(/26 December 2026: /g)).toHaveLength(1);
		expect(text).toContain('25 December 2026: Friends can say well done on the hikes you share with them');
	});
});
