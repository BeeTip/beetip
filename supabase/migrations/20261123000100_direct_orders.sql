begin;

create function private.place_order(p_operation_id uuid,p_listing_id uuid,p_listing_version integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_listing public.listings%rowtype;
  v_receipt private.operation_receipts%rowtype;
  v_hash text;
  v_now timestamptz;
  v_customer uuid;
  v_provider uuid;
  v_fee integer;
  v_order uuid := gen_random_uuid();
  v_conversation uuid := gen_random_uuid();
  v_count integer;
  v_spending bigint;
begin
  if not private.is_active_member() then raise exception 'PERMISSION: Confirmed active account required'; end if;
  if p_operation_id is null or p_listing_id is null or p_listing_version is null or p_listing_version<1 then raise exception 'VALIDATION: Invalid acceptance'; end if;
  v_hash := encode(sha256(convert_to(jsonb_build_object('listing',p_listing_id,'listingVersion',p_listing_version)::text,'UTF8')),'hex');
  insert into private.operation_receipts(actor_id,operation_id,command,payload_hash)
    values(v_actor,p_operation_id,'place_order',v_hash) on conflict do nothing;
  select * into strict v_receipt from private.operation_receipts where actor_id=v_actor and operation_id=p_operation_id for update;
  if v_receipt.command<>'place_order' or v_receipt.payload_hash<>v_hash then raise exception 'CONFLICT: Changed operation payload'; end if;
  if v_receipt.result_id is not null then return v_receipt.result_id; end if;

  select * into v_listing from public.listings where id=p_listing_id for update;
  if not found then raise exception 'PERMISSION: Listing unavailable'; end if;
  v_now := clock_timestamp();
  if v_listing.status<>'active' then raise exception 'CONFLICT: Listing closed'; end if;
  if v_listing.cutoff_at<=v_now then raise exception 'CONFLICT: Listing expired'; end if;
  if v_listing.version<>p_listing_version then raise exception 'CONFLICT: Confirm current listing terms'; end if;
  if v_listing.owner_id=v_actor then raise exception 'PERMISSION: Cannot order own listing'; end if;
  v_customer := case when v_listing.type='request' then v_listing.owner_id else v_actor end;
  v_provider := case when v_listing.type='request' then v_actor else v_listing.owner_id end;
  v_fee := v_listing.fee;
  perform 1 from public.members where id in (v_customer,v_provider) order by id for share;
  v_now := clock_timestamp();
  if v_listing.cutoff_at<=v_now then raise exception 'CONFLICT: Listing expired'; end if;
  if not private.is_active_member() then raise exception 'PERMISSION: Confirmed active account required'; end if;
  if (select count(*) from public.members m join auth.users u on u.id=m.id where m.id in (v_customer,v_provider)
    and m.status<>'suspended' and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false))<>2 then
    raise exception 'PERMISSION: Active confirmed counterparties required'; end if;
  select count(*),coalesce(sum(r.amount),0) into v_count,v_spending
    from public.reservations r where r.listing_id=p_listing_id and r.released_at is null
      and (r.funding_verified_at is not null or r.expires_at>v_now);
  if v_listing.type='trip' and exists (
    select 1 from public.orders o join public.reservations r on r.order_id=o.id
    where o.listing_id=p_listing_id and o.customer_id=v_customer and o.state='awaiting_payment'
      and r.released_at is null and (r.funding_verified_at is not null or r.expires_at>v_now)
  ) then raise exception 'CONFLICT: Active order already exists'; end if;
  if v_count>=v_listing.capacity or v_spending+v_listing.budget>v_listing.spending_capacity then
    raise exception 'CONFLICT: Customer or spending capacity full'; end if;
  if v_listing.type='request' and exists(select 1 from public.orders where request_id=p_listing_id) then
    raise exception 'CONFLICT: Request already accepted'; end if;

  insert into public.conversations(id,kind,requester_id,next_sequence) values(v_conversation,'order',v_customer,1);
  insert into public.orders(id,listing_id,request_id,trip_id,customer_id,provider_id,conversation_id,created_at)
    values(v_order,p_listing_id,case when v_listing.type='request' then p_listing_id end,
      case when v_listing.type='trip' then p_listing_id end,v_customer,v_provider,v_conversation,v_now);
  insert into public.order_terms(order_id,listing_version,terms,created_at)
    values(v_order,v_listing.version,jsonb_build_object('type',v_listing.type,'title',v_listing.title,'shop',v_listing.shop,'area',v_listing.area,'category',v_listing.category,'items',v_listing.items,
      'budget',v_listing.budget,'fee',v_fee,'destination',v_listing.destination,'start',v_listing.start_at,'end',v_listing.end_at,'cutoff',v_listing.cutoff_at),v_now);
  insert into public.reservations(order_id,listing_id,customer_id,amount,expires_at)
    values(v_order,p_listing_id,v_customer,v_listing.budget,least(v_now+interval '15 minutes',v_listing.cutoff_at));
  if v_listing.type='request' then update public.listings set status='closed' where id=p_listing_id; end if;
  insert into public.conversation_members(conversation_id,member_id,role)
    values(v_conversation,v_customer,'customer'),(v_conversation,v_provider,'provider');
  insert into private.audit_events(actor_id,operation_id,event_type,target_id,detail,created_at)
    values(v_actor,p_operation_id,'order_accepted',v_order,jsonb_build_object('listingVersion',v_listing.version),v_now);
  insert into private.acceptance_notification_intents(order_id,recipient_id,event_type,created_at)
    select v_order,recipient,'order_accepted',v_now from unnest(array[v_customer,v_provider]) recipient where recipient<>v_actor;
  update private.operation_receipts set result_id=v_order where actor_id=v_actor and operation_id=p_operation_id;
  return v_order;
exception when unique_violation then raise exception 'CONFLICT: Already accepted';
end;
$$;

create function public.place_order(p_operation_id uuid,p_listing_id uuid,p_listing_version integer)
returns uuid language sql security invoker set search_path='' as $$
  select private.place_order(p_operation_id,p_listing_id,p_listing_version);
$$;

revoke all on function private.place_order(uuid,uuid,integer),public.place_order(uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function private.place_order(uuid,uuid,integer),public.place_order(uuid,uuid,integer)
  to authenticated;

revoke execute on function public.accept_order(uuid,uuid,integer,uuid,integer),
  private.accept_order(uuid,uuid,integer,uuid,integer),
  public.save_offer(uuid,uuid,uuid,integer,integer,integer,text),
  private.save_offer(uuid,uuid,uuid,integer,integer,integer,text),
  public.offer_listing(uuid),private.offer_listing(uuid),
  public.browse_offers(uuid,timestamptz,uuid),private.browse_offers(uuid,timestamptz,uuid)
  from public,anon,authenticated;
revoke select on public.offers,public.offer_revisions from anon,authenticated;

create function private.require_fixed_listing() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.negotiable or new.bound<>new.fee then
    raise exception 'VALIDATION: Listing fees must be fixed';
  end if;
  return new;
end;
$$;
revoke all on function private.require_fixed_listing() from public,anon,authenticated;
create trigger listings_fixed_fee before insert or update of fee,bound,negotiable on public.listings
  for each row execute function private.require_fixed_listing();

create function private.owned_listing_order_counts(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(counts.listing_id,counts.count),'{}'::jsonb)
  from (
    select o.listing_id,count(*) count
    from public.orders o join public.listings l on l.id=o.listing_id
    join public.reservations r on r.order_id=o.id
    where private.is_active_member() and l.owner_id=auth.uid() and l.id=any(p_ids)
      and o.state not in ('cancelled','expired')
      and (o.state<>'awaiting_payment' or (r.released_at is null
        and (r.funding_verified_at is not null or r.expires_at>statement_timestamp())))
    group by o.listing_id
  ) counts;
$$;
create function public.owned_listing_order_counts(p_ids uuid[]) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.owned_listing_order_counts(p_ids);
$$;
revoke all on function private.owned_listing_order_counts(uuid[]),public.owned_listing_order_counts(uuid[])
  from public,anon,authenticated;
grant execute on function private.owned_listing_order_counts(uuid[]),public.owned_listing_order_counts(uuid[])
  to authenticated;

-- Once demo checkout succeeds, the pre-payment time limit must no longer close the order.
create function private.keep_paid_demo_reservation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.reservations set expires_at='infinity' where order_id=new.order_id and released_at is null;
  return new;
end;
$$;
revoke all on function private.keep_paid_demo_reservation() from public,anon,authenticated;
create trigger booth_payments_keep_reservation after update of confirmed_at on private.booth_payments
  for each row when (old.confirmed_at is null and new.confirmed_at is not null)
  execute function private.keep_paid_demo_reservation();

update public.reservations r set expires_at='infinity'
from private.booth_payments p join public.orders o on o.id=p.order_id
where r.order_id=p.order_id and p.confirmed_at is not null and r.released_at is null
  and o.state='awaiting_payment';

create or replace function private.browse_listings(p_type text,p_category text,p_search text,p_day date,p_before timestamptz,p_before_id uuid,p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]'::jsonb) from (
    select l.created_at,l.id,jsonb_build_object('id',l.id,'type',l.type,'title',l.title,'shop',l.shop,'category',l.category,'area',l.area,
      'items',l.items,'budget',l.budget,'fee',l.fee,'capacity',l.capacity,'spendingCapacity',l.spending_capacity,
      'start',l.start_at,'end',l.end_at,'cutoff',l.cutoff_at,'status',l.status,'version',l.version,'created_at',l.created_at) as row_data
    from public.listings l join public.members m on m.id=l.owner_id
    where l.status='active' and l.cutoff_at>now() and l.end_at>now() and m.status<>'suspended'
      and (p_type='all' or l.type=p_type) and (p_category='Semua' or l.category=p_category)
      and char_length(p_search)<=100 and position(lower(p_search) in lower(l.title || ' ' || l.shop || ' ' || l.area))>0
      and (p_day is null or (l.start_at>=p_day::timestamp at time zone 'Asia/Jakarta' and l.start_at<(p_day+1)::timestamp at time zone 'Asia/Jakarta'))
      and ((p_before is null and p_before_id is null) or (l.created_at,l.id)<(p_before,p_before_id))
      and (p_id is null or l.id=p_id)
    order by l.created_at desc,l.id desc limit 21
  ) rows;
$$;

commit;
