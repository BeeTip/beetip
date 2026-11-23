begin;

alter table private.order_amendments drop constraint order_amendments_budget_check;
alter table private.order_amendments add constraint order_amendments_budget_check
  check (budget between 0 and 150000 and (budget=0)=(items='[]'::jsonb));

alter table private.purchase_allocations add column original_item_index integer check (original_item_index>=0);

create function private.removed_unpurchased_index(p_order uuid,p_before jsonb,p_after jsonb)
returns integer language sql stable set search_path='' as $$
  select i from generate_series(0,jsonb_array_length(p_before)-1) as i
  where p_after=(p_before-i) and not exists (
    select 1 from private.purchase_allocations a where a.order_id=p_order and a.item_index=i
  )
  order by i limit 1;
$$;
revoke all on function private.removed_unpurchased_index(uuid,jsonb,jsonb) from public,anon,authenticated;

create or replace function private.guard_purchased_items() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_items jsonb;
begin
  insert into private.purchase_order_totals as totals(order_id) values (new.order_id)
    on conflict (order_id) do update set spent=totals.spent;
  if exists (select 1 from private.purchase_completions where order_id=new.order_id) then
    raise exception 'CONFLICT: Shopping already completed';
  end if;
  v_items := private.purchase_items(new.order_id);
  if jsonb_array_length(new.items)<jsonb_array_length(v_items) then
    if private.removed_unpurchased_index(new.order_id,v_items,new.items) is null then
      raise exception 'CONFLICT: Purchased items cannot change';
    end if;
  elsif exists (select 1 from private.purchase_allocations a where a.order_id=new.order_id
    and (v_items->a.item_index) is distinct from (new.items->a.item_index)) then
    raise exception 'CONFLICT: Purchased items cannot change';
  end if;
  return new;
end;
$$;

create or replace function private.amend_order(p_operation_id uuid,p_order uuid,p_action text,p_version integer,
  p_amendment uuid,p_items jsonb,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_order public.orders%rowtype;
  v_res public.reservations%rowtype;
  v_receipt private.operation_receipts%rowtype;
  v_change private.order_amendments%rowtype;
  v_hash text;
  v_item jsonb;
  v_current_items jsonb;
  v_budget bigint := 0;
  v_used bigint;
  v_limit bigint;
  v_capacity integer;
  v_removed integer;
  v_id uuid;
  v_event uuid;
begin
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  if p_operation_id is null or p_order is null or p_version is null or p_version<1
    or p_action is null or p_action not in ('propose','approve','reject')
    or (p_action='propose' and (p_amendment is not null or p_items is null or p_reason is null))
    or (p_action<>'propose' and (p_amendment is null or p_items is not null or p_reason is not null)) then
    raise exception 'VALIDATION: Invalid amendment command';
  end if;
  select * into v_order from public.orders where id=p_order
    and v_actor=case when p_action='propose' then provider_id else customer_id end;
  if not found then raise exception 'PERMISSION: Amendment unavailable'; end if;

  if p_action='propose' then
    if jsonb_typeof(p_items)<>'array' or char_length(btrim(p_reason)) not between 1 and 400
      or char_length(p_reason)>400 then raise exception 'VALIDATION: Invalid amendment terms'; end if;
    if jsonb_array_length(p_items)>20 then raise exception 'VALIDATION: Invalid items'; end if;
    for v_item in select value from jsonb_array_elements(p_items) loop
      if jsonb_typeof(v_item)<>'object' or not (v_item ?& array['name','specification','quantity','unitBudget'])
        or (v_item - array['name','specification','quantity','unitBudget'])<>'{}'::jsonb
        or jsonb_typeof(v_item->'name')<>'string' or jsonb_typeof(v_item->'specification')<>'string'
        or char_length(btrim(v_item->>'name')) not between 1 and 100 or char_length(v_item->>'name')>100
        or char_length(v_item->>'specification')>200
        or jsonb_typeof(v_item->'quantity')<>'number' or (v_item->>'quantity') !~ '^[0-9]{1,2}$'
        or jsonb_typeof(v_item->'unitBudget')<>'number' or (v_item->>'unitBudget') !~ '^[0-9]{1,6}$' then
        raise exception 'VALIDATION: Invalid item';
      end if;
      if (v_item->>'quantity')::integer not between 1 and 50 or (v_item->>'unitBudget')::integer not between 1000 and 150000 then
        raise exception 'VALIDATION: Invalid quantity or item budget';
      end if;
      v_budget := v_budget + (v_item->>'quantity')::integer * (v_item->>'unitBudget')::integer;
    end loop;
    if v_budget>150000 then raise exception 'VALIDATION: Order budget exceeds Rp150000'; end if;
  end if;

  v_hash := encode(sha256(convert_to(jsonb_build_array(p_order,p_action,p_version,p_amendment,p_items,p_reason)::text,'UTF8')),'hex');
  insert into private.operation_receipts(actor_id,operation_id,command,payload_hash)
    values(v_actor,p_operation_id,'amend_order',v_hash) on conflict do nothing;
  select * into strict v_receipt from private.operation_receipts
    where actor_id=v_actor and operation_id=p_operation_id for update;
  if v_receipt.command<>'amend_order' or v_receipt.payload_hash<>v_hash then
    raise exception 'CONFLICT: Operation ID already used';
  end if;
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  if v_receipt.result_id is not null then return v_receipt.result_id; end if;

  v_res := private.btp07_lock_payable_order(p_order);
  select * into strict v_order from public.orders where id=p_order;
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  if not v_order.booth_demo or not exists (
    select 1 from private.booth_payments where order_id=p_order and confirmed_at is not null
  ) then raise exception 'CONFLICT: Shopping has not started'; end if;
  if v_order.terms_version<>p_version then raise exception 'CONFLICT: Order terms changed'; end if;
  select * into v_change from private.order_amendments where order_id=p_order and state='pending';
  if p_action='propose' then
    if v_change.id is not null then raise exception 'CONFLICT: An amendment is already pending'; end if;
    select items into v_current_items from private.order_amendments
      where order_id=p_order and state='approved' order by revision desc limit 1;
    if not found then select terms->'items' into v_current_items from public.order_terms where order_id=p_order; end if;
    if p_items=v_current_items or not exists (
      select 1 from generate_series(0,jsonb_array_length(v_current_items)-1) as i
      where p_items=(v_current_items-i)
        or (jsonb_array_length(p_items)=jsonb_array_length(v_current_items)
          and (p_items-i)=(v_current_items-i)
          and p_items->i->'quantity'=v_current_items->i->'quantity')
    ) then raise exception 'VALIDATION: Replace or remove one item at a time'; end if;
    insert into private.order_amendments(order_id,revision,base_terms_version,items,budget,reason)
      select p_order,coalesce(max(revision),0)+1,p_version,p_items,v_budget,p_reason
      from private.order_amendments where order_id=p_order returning id into v_id;
  else
    if v_change.id is distinct from p_amendment or v_change.base_terms_version is distinct from p_version then
      raise exception 'CONFLICT: Amendment changed or already decided';
    end if;
    if p_action='approve' then
      v_current_items := private.purchase_items(p_order);
      v_removed := private.removed_unpurchased_index(p_order,v_current_items,v_change.items);
      select spending_capacity,capacity into strict v_limit,v_capacity from public.listings where id=v_res.listing_id;
      select coalesce(sum(amount),0) into v_used from public.reservations
        where listing_id=v_res.listing_id and order_id<>p_order and released_at is null
          and (funding_verified_at is not null or expires_at>clock_timestamp());
      if v_capacity>1 and v_used+v_change.budget>v_limit then
        raise exception 'CONFLICT: Trip spending capacity full';
      end if;
      if v_change.budget=0 then
        update public.reservations set released_at=clock_timestamp() where order_id=p_order;
        update public.orders set state='cancelled',terms_version=terms_version+1 where id=p_order;
      else
        if v_capacity=1 and v_change.budget>v_limit then
          update public.listings set spending_capacity=v_change.budget where id=v_res.listing_id;
        end if;
        update public.reservations set amount=v_change.budget where order_id=p_order;
        if v_removed is not null then
          update private.purchase_allocations
          set original_item_index=coalesce(original_item_index,item_index),item_index=item_index-1
          where order_id=p_order and item_index>v_removed;
        end if;
        update public.orders set terms_version=terms_version+1 where id=p_order;
      end if;
    end if;
    update private.order_amendments
      set state=case when p_action='approve' then 'approved' else 'rejected' end,decided_at=clock_timestamp()
      where id=v_change.id returning id into v_id;
  end if;
  insert into private.audit_events(actor_id,operation_id,event_type,target_id,detail)
    values(v_actor,p_operation_id,'amendment_'||p_action,p_order,jsonb_build_object('amendmentId',v_id))
    returning id into v_event;
  perform private.enqueue_notification(v_event,'amendment_action',p_order,v_actor,
    array[case when p_action='propose' then v_order.customer_id else v_order.provider_id end]);
  update private.operation_receipts set result_id=v_id where actor_id=v_actor and operation_id=p_operation_id;
  return v_id;
end;
$$;

create or replace function private.read_amendments(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_view jsonb;
begin
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  select jsonb_build_object(
    'version',o.terms_version,'provider',auth.uid()=o.provider_id,
    'editable',o.state='awaiting_payment' and o.booth_demo and r.released_at is null
      and r.expires_at>statement_timestamp()
      and exists (select 1 from private.booth_payments where order_id=o.id and confirmed_at is not null)
      and not exists (select 1 from private.purchase_completions where order_id=o.id)
      and not private.case_cancellation_pending(o.id),
    'items',coalesce(current_terms.items,t.terms->'items'),
    'budget',coalesce(current_terms.budget,(t.terms->>'budget')::bigint),'fee',(t.terms->>'fee')::bigint,
    'history',coalesce(history.entries,'[]'::jsonb))
  into v_view
  from public.orders o join public.reservations r on r.order_id=o.id join public.order_terms t on t.order_id=o.id
  left join lateral (select a.items,a.budget from private.order_amendments a where a.order_id=o.id and a.state='approved'
    order by a.revision desc limit 1) current_terms on true
  cross join lateral (select jsonb_agg(a.entry order by a.revision desc) as entries from (
    select revision,jsonb_build_object('id',id,'revision',revision,'baseVersion',base_terms_version,
      'items',items,'budget',budget,'reason',reason,'state',state) as entry
    from private.order_amendments where order_id=o.id order by revision desc limit 20
  ) a) history
  where o.id=p_order and auth.uid() in (o.customer_id,o.provider_id);
  if not found then raise exception 'PERMISSION: Amendment unavailable'; end if;
  return v_view;
end;
$$;

commit;
