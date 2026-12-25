-- When this comment's author last looked at the hike it is on, so that what was said after it is told as new once.
-- The author's alone, and never sent. Null until they look. It goes with the comment.
alter table comment add column answers_seen_at timestamptz;

-- Which of the two asked, when the friendship began with an accepted request: a request is deleted as it is accepted,
-- so nothing else remembers. Null for an invite link, and for every friendship from before this. acceptance_seen_at is
-- when the one who asked looked at the news of it. Both go with the friendship.
alter table friendship add column asked_by uuid,
    add column acceptance_seen_at timestamptz,
    add constraint friendship_asked_by_check check (asked_by in (user_a, user_b));
