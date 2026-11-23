begin;

create or replace function private.read_order(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not private.is_active_member() then raise exception 'PERMISSION: Confirmed active account required'; end if;
  select jsonb_build_object('id', o.id, 'state', s.state, 'conversationId', o.conversation_id,
    'terms', t.terms || jsonb_build_object('items', private.purchase_items(o.id), 'budget', r.amount),
    'reservationUntil', r.expires_at, 'boothDemo', o.booth_demo,
    'role', case when o.customer_id=auth.uid() then 'customer' else 'provider' end,
    'counterpartName', m.display_name, 'cancellationPending', private.case_cancellation_pending(o.id),
    'hasCase', exists (select 1 from private.order_cases c where c.order_id=o.id),
    'itemChangePending', exists (select 1 from private.order_amendments a where a.order_id=o.id and a.state='pending'),
    'editableItemIndices', case when o.provider_id=auth.uid() then coalesce((
      select jsonb_agg(i.ordinality-1 order by i.ordinality)
      from jsonb_array_elements(private.purchase_items(o.id)) with ordinality i
      where not exists (select 1 from private.purchase_allocations a where a.order_id=o.id and a.item_index=i.ordinality-1)
    ),'[]'::jsonb) end,
    'canSimulatePayment', s.state='booth_awaiting_payment' and o.customer_id=auth.uid())
    into v_result
  from public.orders o join public.order_terms t on t.order_id=o.id
    join public.reservations r on r.order_id=o.id
    join public.members m on m.id=case when o.customer_id=auth.uid() then o.provider_id else o.customer_id end
    cross join lateral (select private.btp13_order_state(o,r) state) s
  where o.id=p_id and auth.uid() in (o.customer_id,o.provider_id);
  if v_result is null then raise exception 'PERMISSION: Order unavailable'; end if;
  return v_result;
end;
$$;

create function private.browse_order_activity(p_role text, p_before timestamptz, p_before_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin
  if not private.is_active_member() then raise exception 'PERMISSION: Confirmed active account required'; end if;
  if p_role is null or p_role not in ('customer','provider') or (p_before is null)<>(p_before_id is null) then
    raise exception 'VALIDATION: Invalid order activity filter';
  end if;
  return (select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]'::jsonb) from (
    select o.id,o.created_at,jsonb_build_object('id',o.id,'created_at',o.created_at,'title',t.terms->>'title',
      'state',private.btp13_order_state(o,r),'counterpartName',m.display_name) row_data
    from public.orders o join public.order_terms t on t.order_id=o.id join public.reservations r on r.order_id=o.id
      join public.members m on m.id=case when p_role='customer' then o.provider_id else o.customer_id end
    where auth.uid()=case when p_role='customer' then o.customer_id else o.provider_id end
      and (p_before is null or (o.created_at,o.id)<(p_before,p_before_id))
    order by o.created_at desc,o.id desc limit 21
  ) rows);
end;
$$;

create function public.browse_order_activity(p_role text, p_before timestamptz default null, p_before_id uuid default null)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select private.browse_order_activity(p_role,p_before,p_before_id);
$$;

revoke all on function private.browse_order_activity(text,timestamptz,uuid), public.browse_order_activity(text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function private.browse_order_activity(text,timestamptz,uuid), public.browse_order_activity(text,timestamptz,uuid) to authenticated;

commit;
