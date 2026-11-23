create function private.browse_order_chats(p_order uuid,p_before timestamptz,p_before_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := auth.uid();
begin
  if not private.is_active_member() then raise exception 'PERMISSION: Active account required'; end if;
  if (p_before is null)<>(p_before_id is null) or (p_order is not null and p_before is not null) then
    raise exception 'VALIDATION: Invalid chat cursor';
  end if;
  if p_order is not null then perform private.btp08_order_conversation(p_order); end if;

  return (select coalesce(jsonb_agg(jsonb_build_object(
    'orderId',page.id,'title',page.title,'partnerName',page.partner_name,
    'preview',page.preview,'activityAt',page.activity_at,'unread',page.unread
  ) order by page.activity_at desc,page.id desc),'[]'::jsonb)
  from (
    select o.id,t.terms->>'title' as title,m.display_name as partner_name,
      latest.body as preview,coalesce(latest.created_at,o.created_at) as activity_at,
      (select count(*) from public.messages incoming where incoming.conversation_id=o.conversation_id
        and incoming.sender_id<>v_actor and incoming.sequence>coalesce(r.last_sequence,0)) as unread
    from public.orders o
    join public.order_terms t on t.order_id=o.id
    join public.members m on m.id=case when o.customer_id=v_actor then o.provider_id else o.customer_id end
    left join public.conversation_reads r on r.conversation_id=o.conversation_id and r.member_id=v_actor
    left join lateral (select body,created_at from public.messages where conversation_id=o.conversation_id
      order by sequence desc limit 1) latest on true
    where v_actor in (o.customer_id,o.provider_id) and private.can_read_conversation(o.conversation_id)
      and (p_order is null or o.id=p_order)
      and (p_before is null or (coalesce(latest.created_at,o.created_at),o.id)<(p_before,p_before_id))
    order by activity_at desc,o.id desc limit 21
  ) page);
end;
$$;

create function public.browse_order_chats(p_order uuid default null,p_before timestamptz default null,p_before_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.browse_order_chats(p_order,p_before,p_before_id);
$$;
revoke all on function private.browse_order_chats(uuid,timestamptz,uuid),public.browse_order_chats(uuid,timestamptz,uuid)
  from public,anon,authenticated;
grant execute on function private.browse_order_chats(uuid,timestamptz,uuid),public.browse_order_chats(uuid,timestamptz,uuid)
  to authenticated;

update private.notification_rules set title='Pesanan baru dibuat' where event_type='order_accepted';
update private.notification_rules set title='Pesan chat baru' where event_type='order_message';
update private.notification_rules set title='Ada pembaruan barang titipan' where event_type='amendment_action';

create or replace function private.notification_visible(p_recipient uuid,p_type text,p_target uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select p_recipient=auth.uid() and private.is_active_member()
    and p_type not in ('offer_received','offer_changed','offer_withdrawn','listing_changed')
    and private.notification_target_allowed(p_recipient,p_type,p_target)
    and (p_type not in ('support_opened','support_assigned','support_message')
      or not exists(select 1 from public.conversation_members cm where cm.conversation_id=p_target and cm.member_id=p_recipient and cm.role='support')
        and p_type<>'support_opened'
      or private.has_staff_role('support'));
$$;

alter function private.notification_target(uuid) rename to notification_target_before_direct_orders;
create function private.notification_target(p_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare v_event text; v_target uuid;
begin
  select event_type,target_id into v_event,v_target from public.notifications
    where id=p_id and private.notification_visible(recipient_id,event_type,target_id);
  if not found then raise exception 'PERMISSION: Notification unavailable'; end if;
  case v_event
    when 'order_message' then return '/chat/'||v_target::text;
    when 'amendment_action' then return '/orders/'||v_target::text||'?bagian=barang';
    when 'listing_moderated' then
      if exists(select 1 from public.listings where id=v_target and owner_id=auth.uid()) then return '/account/listings'; end if;
      return '/';
    else return private.notification_target_before_direct_orders(p_id);
  end case;
end;
$$;
create or replace function public.notification_target(p_id uuid)
returns text language sql stable security invoker set search_path='' as $$ select private.notification_target(p_id); $$;
revoke all on function private.notification_target(uuid),private.notification_target_before_direct_orders(uuid)
  from public,anon,authenticated;
grant execute on function private.notification_target(uuid) to authenticated;
