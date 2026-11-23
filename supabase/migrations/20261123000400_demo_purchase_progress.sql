begin;

create function private.record_demo_purchase(p_operation_id uuid, p_order uuid, p_version integer, p_item integer, p_quantity integer, p_total bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_order public.orders%rowtype;
  v_res public.reservations%rowtype;
  v_operation private.operation_receipts%rowtype;
  v_hash text;
  v_item jsonb;
  v_prior_quantity bigint;
  v_spent bigint;
  v_entry uuid;
begin
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  if p_operation_id is null or p_version is null or p_version<1 or p_item is null or p_item not between 0 and 19
    or p_quantity is null or p_quantity not between 1 and 50 or p_total is null or p_total not between 1 and 150000 then
    raise exception 'VALIDATION: Invalid simulated purchase';
  end if;
  select * into v_order from public.orders where id=p_order and provider_id=v_actor and booth_demo;
  if not found then raise exception 'PERMISSION: Purchase unavailable'; end if;

  v_hash := encode(sha256(convert_to(jsonb_build_array(p_order,p_version,p_item,p_quantity,p_total)::text,'UTF8')),'hex');
  insert into private.operation_receipts(actor_id,operation_id,command,payload_hash)
    values(v_actor,p_operation_id,'record_demo_purchase',v_hash) on conflict do nothing;
  select * into strict v_operation from private.operation_receipts
    where actor_id=v_actor and operation_id=p_operation_id for update;
  if v_operation.command<>'record_demo_purchase' or v_operation.payload_hash<>v_hash then
    raise exception 'CONFLICT: Operation ID already used';
  end if;
  if private.is_active_member() is not true then raise exception 'PERMISSION: Active member required'; end if;
  if v_operation.result_id is not null then return v_operation.result_id; end if;

  v_res := private.btp07_lock_payable_order(p_order);
  select * into strict v_order from public.orders where id=p_order;
  if private.is_active_member() is not true or v_order.provider_id<>v_actor or not v_order.booth_demo then
    raise exception 'PERMISSION: Purchase unavailable';
  end if;
  if v_order.terms_version<>p_version then raise exception 'CONFLICT: Order terms changed'; end if;
  insert into private.purchase_order_totals as totals(order_id) values(p_order)
    on conflict (order_id) do update set spent=totals.spent returning spent into v_spent;
  if not private.funding_purchase_ready(p_order) then raise exception 'CONFLICT: Purchase funding or approval pending'; end if;
  if exists (select 1 from private.purchase_completions where order_id=p_order) then
    raise exception 'CONFLICT: Shopping already completed';
  end if;

  v_item:=private.purchase_items(p_order)->p_item;
  if v_item is null then raise exception 'VALIDATION: Invalid order item or quantity'; end if;
  select coalesce(sum(quantity),0) into v_prior_quantity from private.purchase_allocations where order_id=p_order and item_index=p_item;
  if v_prior_quantity+p_quantity>(v_item->>'quantity')::integer then raise exception 'CONFLICT: Order item quantity exceeded'; end if;
  if v_spent+p_total>v_res.amount or p_total>p_quantity*(v_item->>'unitBudget')::bigint then
    raise exception 'CONFLICT: Approved purchase budget exceeded';
  end if;

  insert into private.purchase_receipts(provider_id,listing_id,anchor_order_id,merchant,merchant_key,reference,reference_key,purchased_on)
    values(v_actor,v_order.listing_id,p_order,'Catatan belanja demo','DEMO/'||p_order,p_operation_id::text,p_operation_id::text,
      (clock_timestamp() at time zone 'Asia/Jakarta')::date) returning id into v_entry;
  insert into private.purchase_receipt_lines(receipt_id,line_no,label,quantity,allocated_quantity,gross)
    values(v_entry,1,v_item->>'name',p_quantity,p_quantity,p_total);
  insert into private.purchase_receipt_discounts(receipt_id,amount) values(v_entry,0);
  insert into private.purchase_allocations(order_id,terms_version,item_index,receipt_id,line_no,quantity,gross,discount)
    values(p_order,p_version,p_item,v_entry,1,p_quantity,p_total,0);
  update private.purchase_order_totals set spent=v_spent+p_total where order_id=p_order;
  insert into private.audit_events(actor_id,operation_id,event_type,target_id,detail)
    values(v_actor,p_operation_id,'purchase_demo_item',p_order,jsonb_build_object('resultId',v_entry,'termsVersion',p_version));
  update private.operation_receipts set result_id=v_entry where actor_id=v_actor and operation_id=p_operation_id;
  return v_entry;
end;
$$;

create function public.record_demo_purchase(p_operation_id uuid, p_order uuid, p_version integer, p_item integer, p_quantity integer, p_total bigint)
returns uuid language sql security invoker set search_path='' as $$
  select private.record_demo_purchase(p_operation_id,p_order,p_version,p_item,p_quantity,p_total);
$$;

revoke all on function private.record_demo_purchase(uuid,uuid,integer,integer,integer,bigint), public.record_demo_purchase(uuid,uuid,integer,integer,integer,bigint) from public,anon,authenticated;
grant execute on function private.record_demo_purchase(uuid,uuid,integer,integer,integer,bigint), public.record_demo_purchase(uuid,uuid,integer,integer,integer,bigint) to authenticated;

commit;
