alter table public.ai_messages drop constraint ai_messages_action_status_check;
alter table public.ai_messages add constraint ai_messages_action_status_check
  check (action_status is null or action_status in ('pending', 'confirming', 'confirmed', 'rejected'));
