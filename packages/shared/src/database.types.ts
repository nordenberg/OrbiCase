
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"details": NonNullable<Json>,"id": number,"org_id": string,"target_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: never,"org_id": string,"target_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: never,"org_id"?: string,"target_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"case_access": {
                  Row: {
                    "case_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"user_id": string
                  }
                  Update: {
                    "case_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_access_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"case_access_exclusions": {
                  Row: {
                    "case_id": string,"created_at": string,"created_by": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"created_at"?: string,"created_by"?: string | null,"user_id": string
                  }
                  Update: {
                    "case_id"?: string,"created_at"?: string,"created_by"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_access_exclusions_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"case_attachments": {
                  Row: {
                    "added_by": string | null,"case_id": string,"created_at": string,"event_id": string | null,"file_id": string,"id": string,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"case_id": string,"created_at"?: string,"event_id"?: string | null,"file_id": string,"id"?: string,"source"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"case_id"?: string,"created_at"?: string,"event_id"?: string | null,"file_id"?: string,"id"?: string,"source"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_attachments_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_attachments_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_attachments_file_id_fkey"
      columns: ["file_id"]
isOneToOne: false
      referencedRelation: "stored_files"
      referencedColumns: ["id"]
    }
                  ]
                },"case_event_revisions": {
                  Row: {
                    "change": string,"content_json": Json | null,"content_text": string | null,"event_id": string,"id": string,"is_public": boolean,"replaced_at": string,"replaced_by": string | null,"version_written_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "change": string,"content_json"?: Json | null,"content_text"?: string | null,"event_id": string,"id"?: string,"is_public": boolean,"replaced_at"?: string,"replaced_by"?: string | null,"version_written_at": string
                  }
                  Update: {
                    "change"?: string,"content_json"?: Json | null,"content_text"?: string | null,"event_id"?: string,"id"?: string,"is_public"?: boolean,"replaced_at"?: string,"replaced_by"?: string | null,"version_written_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_event_revisions_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    }
                  ]
                },"case_events": {
                  Row: {
                    "actor_email": string | null,"actor_id": string | null,"case_id": string,"content_json": Json | null,"content_text": string | null,"created_at": string,"deleted_at": string | null,"deleted_by": string | null,"edited_at": string | null,"event_type": string,"external_event_id": string | null,"id": string,"metadata": NonNullable<Json>,"parent_event_id": string | null,"search_tsv": unknown,"visible_to_user_ids": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_email"?: string | null,"actor_id"?: string | null,"case_id": string,"content_json"?: Json | null,"content_text"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"edited_at"?: string | null,"event_type"?: string,"external_event_id"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"parent_event_id"?: string | null,"search_tsv"?: never,"visible_to_user_ids"?: (string)[] | null
                  }
                  Update: {
                    "actor_email"?: string | null,"actor_id"?: string | null,"case_id"?: string,"content_json"?: Json | null,"content_text"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"deleted_by"?: string | null,"edited_at"?: string | null,"event_type"?: string,"external_event_id"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"parent_event_id"?: string | null,"search_tsv"?: never,"visible_to_user_ids"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_events_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_events_parent_event_id_fkey"
      columns: ["parent_event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    }
                  ]
                },"case_helpers": {
                  Row: {
                    "added_by": string | null,"case_id": string,"created_at": string,"minutes": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"case_id": string,"created_at"?: string,"minutes": number,"user_id": string
                  }
                  Update: {
                    "added_by"?: string | null,"case_id"?: string,"created_at"?: string,"minutes"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_helpers_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"case_moves": {
                  Row: {
                    "case_id": string,"case_title": string,"cases": number,"comment": string | null,"files": number,"from_org": string,"id": string,"moved_at": string,"moved_by": string | null,"returned_at": string | null,"returned_by": string | null,"seen_at": string | null,"to_org": string,"undone_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"case_title": string,"cases": number,"comment"?: string | null,"files": number,"from_org": string,"id"?: string,"moved_at"?: string,"moved_by"?: string | null,"returned_at"?: string | null,"returned_by"?: string | null,"seen_at"?: string | null,"to_org": string,"undone_at"?: string | null
                  }
                  Update: {
                    "case_id"?: string,"case_title"?: string,"cases"?: number,"comment"?: string | null,"files"?: number,"from_org"?: string,"id"?: string,"moved_at"?: string,"moved_by"?: string | null,"returned_at"?: string | null,"returned_by"?: string | null,"seen_at"?: string | null,"to_org"?: string,"undone_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_moves_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_moves_from_org_fkey"
      columns: ["from_org"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_moves_to_org_fkey"
      columns: ["to_org"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"case_participants": {
                  Row: {
                    "added_at": string,"added_by": string | null,"case_id": string,"notify_email": string | null,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"case_id": string,"notify_email"?: string | null,"role"?: string,"user_id": string
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"case_id"?: string,"notify_email"?: string | null,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_participants_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"case_topics": {
                  Row: {
                    "author_id": string | null,"case_id": string,"converted_case_id": string | null,"last_activity_at": string,"reply_count": number,"resolved_at": string | null,"resolved_by": string | null,"topic_event_id": string,"visible_to_user_ids": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"case_id": string,"converted_case_id"?: string | null,"last_activity_at": string,"reply_count"?: number,"resolved_at"?: string | null,"resolved_by"?: string | null,"topic_event_id": string,"visible_to_user_ids"?: (string)[] | null
                  }
                  Update: {
                    "author_id"?: string | null,"case_id"?: string,"converted_case_id"?: string | null,"last_activity_at"?: string,"reply_count"?: number,"resolved_at"?: string | null,"resolved_by"?: string | null,"topic_event_id"?: string,"visible_to_user_ids"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_topics_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_topics_converted_case_id_fkey"
      columns: ["converted_case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "case_topics_topic_event_id_fkey"
      columns: ["topic_event_id"]
isOneToOne: true
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    }
                  ]
                },"cases": {
                  Row: {
                    "access_mode": string,"ancestor_ids": (string)[],"assignee_id": string | null,"child_access_default": string,"closed_at": string | null,"created_at": string,"created_by": string,"custom_fields": NonNullable<Json>,"depth": number,"description_json": Json | null,"due_date": string | null,"id": string,"kind": string,"owner_org_id": string,"parent_case_id": string | null,"priority": number | null,"remaining_minutes": number | null,"root_case_id": string,"search_tsv": unknown,"start_date": string | null,"status": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_mode": string,"ancestor_ids"?: (string)[],"assignee_id"?: string | null,"child_access_default"?: string,"closed_at"?: string | null,"created_at"?: string,"created_by"?: string,"custom_fields"?: NonNullable<Json>,"depth"?: number,"description_json"?: Json | null,"due_date"?: string | null,"id"?: string,"kind"?: string,"owner_org_id"?: string,"parent_case_id"?: string | null,"priority"?: number | null,"remaining_minutes"?: number | null,"root_case_id": string,"search_tsv"?: never,"start_date"?: string | null,"status"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "access_mode"?: string,"ancestor_ids"?: (string)[],"assignee_id"?: string | null,"child_access_default"?: string,"closed_at"?: string | null,"created_at"?: string,"created_by"?: string,"custom_fields"?: NonNullable<Json>,"depth"?: number,"description_json"?: Json | null,"due_date"?: string | null,"id"?: string,"kind"?: string,"owner_org_id"?: string,"parent_case_id"?: string | null,"priority"?: number | null,"remaining_minutes"?: number | null,"root_case_id"?: string,"search_tsv"?: never,"start_date"?: string | null,"status"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cases_owner_org_id_fkey"
      columns: ["owner_org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cases_parent_case_id_fkey"
      columns: ["parent_case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"employer_time": {
                  Row: {
                    "minutes": (number)[],"org_id": string,"updated_at": string,"updated_by": string | null,"user_id": string,"week1_start": string,"weeks": number
                  }
                  ComputedFields: never
                  Insert: {
                    "minutes": (number)[],"org_id": string,"updated_at"?: string,"updated_by"?: string | null,"user_id": string,"week1_start": string,"weeks"?: number
                  }
                  Update: {
                    "minutes"?: (number)[],"org_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"user_id"?: string,"week1_start"?: string,"weeks"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "employer_time_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"engagements": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"batch_id": string | null,"contact_email": string | null,"created_at": string,"customer_email": string | null,"ends_on": string | null,"id": string,"minutes": (number)[],"name": string | null,"org_id": string,"person_seen_at": string | null,"proposed_by": string | null,"proposed_side": string,"starts_on": string,"updated_at": string,"user_id": string,"week1_start": string,"weeks": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"batch_id"?: string | null,"contact_email"?: string | null,"created_at"?: string,"customer_email"?: string | null,"ends_on"?: string | null,"id"?: string,"minutes": (number)[],"name"?: string | null,"org_id": string,"person_seen_at"?: string | null,"proposed_by"?: string | null,"proposed_side": string,"starts_on": string,"updated_at"?: string,"user_id": string,"week1_start": string,"weeks"?: number
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"batch_id"?: string | null,"contact_email"?: string | null,"created_at"?: string,"customer_email"?: string | null,"ends_on"?: string | null,"id"?: string,"minutes"?: (number)[],"name"?: string | null,"org_id"?: string,"person_seen_at"?: string | null,"proposed_by"?: string | null,"proposed_side"?: string,"starts_on"?: string,"updated_at"?: string,"user_id"?: string,"week1_start"?: string,"weeks"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "engagements_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_reports": {
                  Row: {
                    "case_id": string,"created_at": string,"event_id": string,"handled_at": string | null,"handled_by": string | null,"id": string,"org_id": string,"reason": string,"reported_by": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"created_at"?: string,"event_id": string,"handled_at"?: string | null,"handled_by"?: string | null,"id"?: string,"org_id": string,"reason": string,"reported_by"?: string,"status"?: string
                  }
                  Update: {
                    "case_id"?: string,"created_at"?: string,"event_id"?: string,"handled_at"?: string | null,"handled_by"?: string | null,"id"?: string,"org_id"?: string,"reason"?: string,"reported_by"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_reports_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_reports_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_reports_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"holidays": {
                  Row: {
                    "calendar_code": string,"code": string,"day": string,"is_eve": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_code": string,"code": string,"day": string,"is_eve"?: boolean
                  }
                  Update: {
                    "calendar_code"?: string,"code"?: string,"day"?: string,"is_eve"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"notifications": {
                  Row: {
                    "actor_id": string | null,"attempts": number,"case_id": string,"created_at": string,"event_id": string | null,"id": number,"kind": string,"last_attempt_at": string | null,"sent_at": string | null,"skipped_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"attempts"?: number,"case_id": string,"created_at"?: string,"event_id"?: string | null,"id"?: never,"kind": string,"last_attempt_at"?: string | null,"sent_at"?: string | null,"skipped_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"attempts"?: number,"case_id"?: string,"created_at"?: string,"event_id"?: string | null,"id"?: never,"kind"?: string,"last_attempt_at"?: string | null,"sent_at"?: string | null,"skipped_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    }
                  ]
                },"notify_outbox": {
                  Row: {
                    "actor_id": string | null,"case_id": string,"created_at": string,"event_id": string | null,"id": number,"kind": string,"target_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"case_id": string,"created_at"?: string,"event_id"?: string | null,"id"?: never,"kind": string,"target_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"case_id"?: string,"created_at"?: string,"event_id"?: string | null,"id"?: never,"kind"?: string,"target_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notify_outbox_case_id_fkey"
      columns: ["case_id"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notify_outbox_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "case_events"
      referencedColumns: ["id"]
    }
                  ]
                },"org_billing": {
                  Row: {
                    "org_id": string,"price_per_user_ore": number | null,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id": string,"price_per_user_ore"?: number | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "org_id"?: string,"price_per_user_ore"?: number | null,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_billing_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_days_off": {
                  Row: {
                    "created_at": string,"created_by": string | null,"day": string,"label": string | null,"minutes": number,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"day": string,"label"?: string | null,"minutes"?: number,"org_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"day"?: string,"label"?: string | null,"minutes"?: number,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_days_off_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_invitations": {
                  Row: {
                    "accepted": boolean | null,"answered_at": string | null,"answered_by": string | null,"created_at": string,"email": string,"expires_at": string,"id": string,"invited_by": string,"org_id": string,"role": string,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted"?: boolean | null,"answered_at"?: string | null,"answered_by"?: string | null,"created_at"?: string,"email": string,"expires_at"?: string,"id"?: string,"invited_by": string,"org_id": string,"role"?: string,"token"?: string
                  }
                  Update: {
                    "accepted"?: boolean | null,"answered_at"?: string | null,"answered_by"?: string | null,"created_at"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string,"org_id"?: string,"role"?: string,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_invitations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organization_members": {
                  Row: {
                    "is_employee": boolean,"leaving_since": string | null,"org_id": string,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "is_employee"?: boolean,"leaving_since"?: string | null,"org_id": string,"role"?: string,"user_id": string
                  }
                  Update: {
                    "is_employee"?: boolean,"leaving_since"?: string | null,"org_id"?: string,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "organization_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"data_region": string,"holiday_calendar": string,"id": string,"is_demo": boolean,"locale": string,"managed_by_org_id": string | null,"name": string,"org_type": string,"plan_tier": string,"planning_trial_ends_at": string | null,"slug": string,"storage_quota_gb": number,"stripe_customer_id": string | null,"subscription_status": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"data_region"?: string,"holiday_calendar"?: string,"id"?: string,"is_demo"?: boolean,"locale"?: string,"managed_by_org_id"?: string | null,"name": string,"org_type"?: string,"plan_tier"?: string,"planning_trial_ends_at"?: string | null,"slug": string,"storage_quota_gb"?: number,"stripe_customer_id"?: string | null,"subscription_status"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"data_region"?: string,"holiday_calendar"?: string,"id"?: string,"is_demo"?: boolean,"locale"?: string,"managed_by_org_id"?: string | null,"name"?: string,"org_type"?: string,"plan_tier"?: string,"planning_trial_ends_at"?: string | null,"slug"?: string,"storage_quota_gb"?: number,"stripe_customer_id"?: string | null,"subscription_status"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "organizations_data_region_fkey"
      columns: ["data_region"]
isOneToOne: false
      referencedRelation: "regions"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "organizations_managed_by_org_id_fkey"
      columns: ["managed_by_org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"project_settings": {
                  Row: {
                    "field_schema": NonNullable<Json>,"project_id": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "field_schema"?: NonNullable<Json>,"project_id": string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "field_schema"?: NonNullable<Json>,"project_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_settings_project_id_fkey"
      columns: ["project_id"]
isOneToOne: true
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limit_hits": {
                  Row: {
                    "action": string,"at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"at"?: string,"user_id": string
                  }
                  Update: {
                    "action"?: string,"at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"region_config": {
                  Row: {
                    "id": boolean,"region": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"region": string
                  }
                  Update: {
                    "id"?: boolean,"region"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "region_config_region_fkey"
      columns: ["region"]
isOneToOne: false
      referencedRelation: "regions"
      referencedColumns: ["code"]
    }
                  ]
                },"regions": {
                  Row: {
                    "code": string,"is_active": boolean,"relay_url": string | null,"short_code": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"is_active"?: boolean,"relay_url"?: string | null,"short_code": string
                  }
                  Update: {
                    "code"?: string,"is_active"?: boolean,"relay_url"?: string | null,"short_code"?: string
                  }
                  Relationships: [
                    
                  ]
                },"stored_files": {
                  Row: {
                    "created_at": string,"file_name": string,"id": string,"marked_for_deletion_at": string | null,"mime_type": string | null,"org_id": string,"reserved_for_case": string | null,"size_bytes": number,"status": string,"storage_path": string,"uploaded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"file_name": string,"id"?: string,"marked_for_deletion_at"?: string | null,"mime_type"?: string | null,"org_id": string,"reserved_for_case"?: string | null,"size_bytes": number,"status"?: string,"storage_path": string,"uploaded_by"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"file_name"?: string,"id"?: string,"marked_for_deletion_at"?: string | null,"mime_type"?: string | null,"org_id"?: string,"reserved_for_case"?: string | null,"size_bytes"?: number,"status"?: string,"storage_path"?: string,"uploaded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "stored_files_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stored_files_reserved_for_case_fkey"
      columns: ["reserved_for_case"]
isOneToOne: false
      referencedRelation: "cases"
      referencedColumns: ["id"]
    }
                  ]
                },"system_admins": {
                  Row: {
                    "granted_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"user_id": string
                  }
                  Update: {
                    "granted_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_day_adjustments": {
                  Row: {
                    "created_at": string,"created_by": string | null,"day": string,"minutes": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"day": string,"minutes": number,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"day"?: string,"minutes"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_days_off": {
                  Row: {
                    "created_at": string,"created_by": string | null,"day": string,"kind": string,"minutes": number,"note": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"day": string,"kind"?: string,"minutes"?: number,"note"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"day"?: string,"kind"?: string,"minutes"?: number,"note"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_identities": {
                  Row: {
                    "color_hex": string,"created_at": string,"email": string,"id": string,"identity_type": string,"is_verified": boolean,"label": string,"org_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color_hex"?: string,"created_at"?: string,"email": string,"id"?: string,"identity_type"?: string,"is_verified"?: boolean,"label": string,"org_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "color_hex"?: string,"created_at"?: string,"email"?: string,"id"?: string,"identity_type"?: string,"is_verified"?: boolean,"label"?: string,"org_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_identities_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"user_inbox_items": {
                  Row: {
                    "assignee_id": string | null,"case_id": string,"case_kind": string,"case_origin": string,"case_status": string,"case_title": string | null,"due_date": string | null,"identity_id": string | null,"identity_type": string,"inbox_state": string,"is_unread": boolean,"last_activity_at": string,"last_message_preview": string | null,"mentioned": boolean,"my_remaining_minutes": number,"my_role": string,"nearest_project_id": string | null,"org_name": string | null,"owner_org_id": string,"parent_case_id": string | null,"path_ids": (string)[] | null,"path_titles": (string)[] | null,"priority": number | null,"project_path": (string)[] | null,"root_case_id": string | null,"root_title": string | null,"snoozed_until": string | null,"subtree_done": number,"subtree_next_due": string | null,"subtree_overdue": number,"subtree_total": number,"subtree_waiting": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"case_id": string,"case_kind"?: string,"case_origin"?: string,"case_status": string,"case_title"?: string | null,"due_date"?: string | null,"identity_id"?: string | null,"identity_type"?: string,"inbox_state"?: string,"is_unread"?: boolean,"last_activity_at"?: string,"last_message_preview"?: string | null,"mentioned"?: boolean,"my_remaining_minutes"?: number,"my_role": string,"nearest_project_id"?: string | null,"org_name"?: string | null,"owner_org_id": string,"parent_case_id"?: string | null,"path_ids"?: (string)[] | null,"path_titles"?: (string)[] | null,"priority"?: number | null,"project_path"?: (string)[] | null,"root_case_id"?: string | null,"root_title"?: string | null,"snoozed_until"?: string | null,"subtree_done"?: number,"subtree_next_due"?: string | null,"subtree_overdue"?: number,"subtree_total"?: number,"subtree_waiting"?: number,"user_id": string
                  }
                  Update: {
                    "assignee_id"?: string | null,"case_id"?: string,"case_kind"?: string,"case_origin"?: string,"case_status"?: string,"case_title"?: string | null,"due_date"?: string | null,"identity_id"?: string | null,"identity_type"?: string,"inbox_state"?: string,"is_unread"?: boolean,"last_activity_at"?: string,"last_message_preview"?: string | null,"mentioned"?: boolean,"my_remaining_minutes"?: number,"my_role"?: string,"nearest_project_id"?: string | null,"org_name"?: string | null,"owner_org_id"?: string,"parent_case_id"?: string | null,"path_ids"?: (string)[] | null,"path_titles"?: (string)[] | null,"priority"?: number | null,"project_path"?: (string)[] | null,"root_case_id"?: string | null,"root_title"?: string | null,"snoozed_until"?: string | null,"subtree_done"?: number,"subtree_next_due"?: string | null,"subtree_overdue"?: number,"subtree_total"?: number,"subtree_waiting"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_inbox_items_identity_id_fkey"
      columns: ["identity_id"]
isOneToOne: false
      referencedRelation: "user_identities"
      referencedColumns: ["id"]
    }
                  ]
                },"user_preferences": {
                  Row: {
                    "avatar_path": string | null,"display_name": string | null,"first_name": string | null,"focus_factor": number,"home_org_id": string | null,"last_case_org_id": string | null,"last_name": string | null,"license_org_id": string | null,"locale": string | null,"notify_mode": string,"planning_enabled": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_path"?: string | null,"display_name"?: string | null,"first_name"?: string | null,"focus_factor"?: number,"home_org_id"?: string | null,"last_case_org_id"?: string | null,"last_name"?: string | null,"license_org_id"?: string | null,"locale"?: string | null,"notify_mode"?: string,"planning_enabled"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "avatar_path"?: string | null,"display_name"?: string | null,"first_name"?: string | null,"focus_factor"?: number,"home_org_id"?: string | null,"last_case_org_id"?: string | null,"last_name"?: string | null,"license_org_id"?: string | null,"locale"?: string | null,"notify_mode"?: string,"planning_enabled"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_preferences_home_org_id_fkey"
      columns: ["home_org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "user_preferences_last_case_org_id_fkey"
      columns: ["last_case_org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "user_preferences_license_org_id_fkey"
      columns: ["license_org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"work_cycle_days": {
                  Row: {
                    "minutes": number,"user_id": string,"week_no": number,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "minutes": number,"user_id": string,"week_no": number,"weekday": number
                  }
                  Update: {
                    "minutes"?: number,"user_id"?: string,"week_no"?: number,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "work_cycle_days_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "work_cycles"
      referencedColumns: ["user_id"]
    }
                  ]
                },"work_cycles": {
                  Row: {
                    "updated_at": string,"updated_by": string | null,"user_id": string,"week1_start": string,"weeks": number
                  }
                  ComputedFields: never
                  Insert: {
                    "updated_at"?: string,"updated_by"?: string | null,"user_id": string,"week1_start": string,"weeks"?: number
                  }
                  Update: {
                    "updated_at"?: string,"updated_by"?: string | null,"user_id"?: string,"week1_start"?: string,"weeks"?: number
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_engagement":
{ Args: { "p_id": string }; Returns: undefined
                           },
"add_working_days":
{ Args: { "p_days": number,"p_from": string }; Returns: string
                           },
"admin_of_reported_event":
{ Args: { "p_event": string }; Returns: boolean
                           },
"admin_orgs_of":
{ Args: { "p_user": string }; Returns: string[]
                           },
"all_have_case_access":
{ Args: { "ids": (string)[],"target_case_id": string }; Returns: boolean
                           },
"all_regions":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"answer_org_invitation":
{ Args: { "p_accept": boolean,"p_id": string }; Returns: undefined
                           },
"answer_org_invitation_by_link":
{ Args: { "p_accept": boolean,"p_token": string }; Returns: undefined
                           },
"apply_case_org_move":
{ Args: { "p_case": string,"p_from": string,"p_org": string }; Returns: number
                           },
"apply_inbox":
{ Args: { "p_cases": (string)[],"p_kind": string,"p_payload": Json,"p_users": (string)[] }; Returns: undefined
                           },
"apply_org_answer":
{ Args: { "p_accept": boolean,"p_by_link": boolean,"p_id": string }; Returns: undefined
                           },
"attach_uploads":
{ Args: { "p_case": string,"p_event": string,"p_files": (string)[] }; Returns: undefined
                           },
"availability":
{ Args: { "p_from": string,"p_to": string,"p_user": string }; Returns: {
              "day": string,"effective": number,"holiday_code": string,"minutes": number,"off_kind": string,"off_note": string,"org_label": string,"reason": string,"scheduled": number
            }[]
                           },
"availability_days":
{ Args: { "p_from": string,"p_to": string,"p_user": string }; Returns: {
              "day": string,"effective": number,"holiday_code": string,"minutes": number,"off_kind": string,"off_note": string,"org_label": string,"reason": string,"scheduled": number
            }[]
                           },
"avatar_owner":
{ Args: { "p_path": string }; Returns: string
                           },
"begin_upload":
{ Args: { "p_case": string,"p_mime": string,"p_name": string,"p_size": number,"p_source"?: string }; Returns: {
              "file_id": string,"storage_path": string
            }[]
                           },
"can_contribute":
{ Args: { "target_case_id": string }; Returns: boolean
                           },
"can_listen":
{ Args: { "p_topic": string }; Returns: boolean
                           },
"can_manage_availability":
{ Args: { "p_user": string }; Returns: boolean
                           },
"can_read_file":
{ Args: { "p_path": string }; Returns: boolean
                           },
"can_see_event":
{ Args: { "p_actor": string,"p_case_id": string,"p_visible": (string)[] }; Returns: boolean
                           },
"can_see_person":
{ Args: { "p_user": string }; Returns: boolean
                           },
"can_see_revision":
{ Args: { "p_event": string,"p_is_public": boolean }; Returns: boolean
                           },
"can_write_file":
{ Args: { "p_path": string }; Returns: boolean
                           },
"cancel_org_invitation":
{ Args: { "p_id": string }; Returns: undefined
                           },
"case_breadcrumb":
{ Args: { "p_case_id": string }; Returns: {
              "has_access": boolean,"id": string,"kind": string,"title": string
            }[]
                           },
"case_fields":
{ Args: { "p_case": string }; Returns: Json
                           },
"case_files":
{ Args: { "p_case": string,"p_include_thread"?: boolean }; Returns: {
              "added_by": string,"created_at": string,"event_id": string,"file_id": string,"file_name": string,"mime_type": string,"size_bytes": number,"source": string,"storage_path": string
            }[]
                           },
"case_moves_out":
{ Args: { "p_org"?: string }; Returns: {
              "can_return": boolean,"case_id": string,"case_title": string,"cases": number,"comment": string,"files": number,"from_name": string,"from_org": string,"id": string,"moved_at": string,"moved_by_name": string,"returned_at": string,"returned_by_name": string,"to_name": string,"to_private": boolean,"undone_at": string
            }[]
                           },
"case_people":
{ Args: { "p_case_id": string }; Returns: {
              "avatar_path": string,"display_name": string,"is_erased": boolean,"role": string,"user_id": string
            }[]
                           },
"case_search_tsv":
{ Args: { "p_description": Json,"p_title": string }; Returns: unknown
                           },
"check_lender":
{ Args: { "p_lender": string,"p_users": (string)[] }; Returns: undefined
                           },
"check_planning_access":
{ Args: { "p_org": string,"p_user": string }; Returns: undefined
                           },
"check_system_admin":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"check_team_access":
{ Args: { "p_org": string }; Returns: undefined
                           },
"check_team_person":
{ Args: { "p_org": string,"p_user": string }; Returns: undefined
                           },
"close_reports":
{ Args: { "p_event": string,"p_status": string }; Returns: undefined
                           },
"create_managed_org":
{ Args: { "p_manager": string,"p_name": string }; Returns: string
                           },
"create_org_invitation":
{ Args: { "p_email": string,"p_org": string,"p_role": string }; Returns: string
                           },
"current_origin":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"current_region":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"customer_by_email":
{ Args: { "p_email": string,"p_user": string }; Returns: {
              "contact_id": string,"kind": string,"org_id": string
            }[]
                           },
"customer_candidate":
{ Args: { "p_org": string,"p_user": string }; Returns: boolean
                           },
"delete_event":
{ Args: { "p_event": string }; Returns: undefined
                           },
"deliver_inbox":
{ Args: { "p_cases": (string)[],"p_kind": string,"p_payload"?: Json,"p_users": (string)[] }; Returns: undefined
                           },
"dismiss_case_move":
{ Args: { "p_move": string }; Returns: undefined
                           },
"dismiss_reports":
{ Args: { "p_event": string }; Returns: undefined
                           },
"doc_plain_text":
{ Args: { "p_doc": Json }; Returns: string
                           },
"edit_event":
{ Args: { "p_event": string,"p_files"?: (string)[],"p_json"?: Json,"p_text": string }; Returns: undefined
                           },
"effective_fields":
{ Args: { "p_case": string }; Returns: Json
                           },
"employer_time_days":
{ Args: { "p_from": string,"p_org": string,"p_to": string,"p_user": string }; Returns: {
              "day": string,"minutes": number
            }[]
                           },
"end_membership":
{ Args: { "p_org": string,"p_user": string }; Returns: number
                           },
"engagement_counts":
{ Args: { "e": Omit<Database["public"]['Tables']["engagements"]['Row'], Database["public"]['Tables']["engagements"]['ComputedFields']>,"p_org": string }; Returns: boolean
                           },
"engagement_customers":
{ Args: { "p_user": string }; Returns: {
              "id": string,"managed": boolean,"name": string
            }[]
                           },
"engagement_minutes_on":
{ Args: { "e": Omit<Database["public"]['Tables']["engagements"]['Row'], Database["public"]['Tables']["engagements"]['ComputedFields']>,"p_day": string }; Returns: number
                           },
"engagement_requests":
{ Args: Record<PropertyKey, never>; Returns: {
              "batch_id": string,"contact_email": string,"ends_on": string,"id": string,"minutes": (number)[],"name": string,"org_id": string,"org_name": string,"starts_on": string,"user_name": string,"user_org_name": string,"weeks": number
            }[]
                           },
"engagement_tie_address":
{ Args: { "p_id": string }; Returns: undefined
                           },
"engagements_for":
{ Args: { "p_org"?: string,"p_user"?: string }; Returns: {
              "accepted_at": string,"can_accept": boolean,"ends_on": string,"id": string,"minutes": (number)[],"my_side": string,"name": string,"org_id": string,"org_name": string,"proposed_side": string,"starts_on": string,"user_id": string,"user_name": string,"week1_start": string,"weeks": number
            }[]
                           },
"erase_user":
{ Args: { "p_user": string }; Returns: undefined
                           },
"event_case_admin":
{ Args: { "p_event": string }; Returns: boolean
                           },
"event_search_tsv":
{ Args: { "p_text": string }; Returns: unknown
                           },
"field_value_ok":
{ Args: { "p_case": string,"p_field": Json,"p_value": Json }; Returns: boolean
                           },
"find_customer":
{ Args: { "p_email": string,"p_user": string }; Returns: {
              "can_create": boolean,"contact_name": string,"employer_id": string,"kind": string,"org_id": string,"org_name": string
            }[]
                           },
"find_user_by_email":
{ Args: { "p_email": string }; Returns: string
                           },
"finish_membership":
{ Args: { "p_org": string,"p_user": string }; Returns: undefined
                           },
"finish_upload":
{ Args: { "p_file": string }; Returns: undefined
                           },
"hand_over_case":
{ Args: { "p_case": string,"p_from": string,"p_org": string,"p_to": string }; Returns: number
                           },
"handover_cases":
{ Args: { "p_org": string,"p_user": string }; Returns: {
              "case_id": string,"due_date": string,"is_assignee": boolean,"is_sole_owner": boolean,"title": string
            }[]
                           },
"handover_list":
{ Args: { "p_org": string,"p_user": string }; Returns: {
              "case_id": string,"due_date": string,"is_assignee": boolean,"is_sole_owner": boolean,"title": string
            }[]
                           },
"has_case_access":
{ Args: { "target_case_id": string }; Returns: boolean
                           },
"hit_rate_limit":
{ Args: { "p_action": string,"p_max": number,"p_window": string }; Returns: undefined
                           },
"invite_to_case":
{ Args: { "p_case": string,"p_email": string,"p_role": string }; Returns: string
                           },
"invite_to_org":
{ Args: { "p_email": string,"p_org": string,"p_role"?: string }; Returns: string
                           },
"is_case_owner":
{ Args: { "target_case_id": string }; Returns: boolean
                           },
"is_org_member":
{ Args: { "min_role"?: string,"target_org_id": string }; Returns: boolean
                           },
"is_person_side":
{ Args: { "p_user": string }; Returns: boolean
                           },
"is_public_mail_domain":
{ Args: { "p_domain": string }; Returns: boolean
                           },
"is_system_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"leave_or_mark":
{ Args: { "p_org": string,"p_user": string }; Returns: number
                           },
"lending_customers":
{ Args: { "p_lender": string }; Returns: {
              "id": string,"managed": boolean,"name": string
            }[]
                           },
"license_org":
{ Args: { "p_user": string }; Returns: string
                           },
"live_notify":
{ Args: { "p_part": string,"p_topic": string }; Returns: undefined
                           },
"live_send":
{ Args: { "p_part": string,"p_topic": string }; Returns: undefined
                           },
"local_today":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"managed_orgs":
{ Args: { "p_manager": string }; Returns: {
              "created_at": string,"id": string,"members": number,"name": string
            }[]
                           },
"mark_engagement_seen":
{ Args: { "p_id": string }; Returns: undefined
                           },
"mentioned_ids":
{ Args: { "p_doc": Json }; Returns: (string)[]
                           },
"move_case_org":
{ Args: { "p_case": string,"p_comment"?: string,"p_org": string }; Returns: undefined
                           },
"my_addresses":
{ Args: Record<PropertyKey, never>; Returns: {
              "email": string,"id": string,"is_login": boolean,"org_id": string,"org_name": string
            }[]
                           },
"my_case_minutes":
{ Args: { "p_case": string,"p_user": string }; Returns: number
                           },
"my_case_orgs":
{ Args: Record<PropertyKey, never>; Returns: {
              "id": string,"is_default": boolean,"name": string,"org_type": string
            }[]
                           },
"my_emails":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"my_employers":
{ Args: Record<PropertyKey, never>; Returns: {
              "has_planning": boolean,"is_admin": boolean,"is_primary": boolean,"name": string,"org_id": string,"pays_license": boolean,"time_minutes": (number)[],"time_week1_start": string,"time_weeks": number
            }[]
                           },
"my_engagement_news":
{ Args: Record<PropertyKey, never>; Returns: {
              "by_name": string,"ends_on": string,"id": string,"minutes": (number)[],"org_name": string,"starts_on": string,"state": string,"weeks": number
            }[]
                           },
"my_locale":
{ Args: Record<PropertyKey, never>; Returns: {
              "chosen": string,"org_default": string
            }[]
                           },
"my_org_invitations":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"email": string,"id": string,"invited_by_name": string,"org_name": string,"role": string
            }[]
                           },
"my_orgs":
{ Args: Record<PropertyKey, never>; Returns: {
              "ends_on": string,"id": string,"kind": string,"managed_by_name": string,"name": string,"role": string,"starts_on": string,"waiting": string
            }[]
                           },
"my_personal_org_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"my_planning_orgs":
{ Args: Record<PropertyKey, never>; Returns: {
              "can_start_trial": boolean,"has_planning": boolean,"holiday_calendar": string,"id": string,"is_admin": boolean,"is_home": boolean,"name": string,"org_type": string,"plan_tier": string,"trial_ends_at": string
            }[]
                           },
"new_case_defaults":
{ Args: Record<PropertyKey, never>; Returns: {
              "due_date": string,"remaining_minutes": number
            }[]
                           },
"note_invite_attempt":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"notification_address":
{ Args: { "p_case": string,"p_user": string }; Returns: string
                           },
"notification_digest":
{ Args: { "p_user": string }; Returns: {
              "actor_name": string,"address": string,"case_id": string,"case_title": string,"created_at": string,"id": number,"kind": string,"preview": string
            }[]
                           },
"notification_due_at":
{ Args: { "p_mode": string,"p_oldest": string }; Returns: string
                           },
"notification_recipients":
{ Args: { "p_outbox": number }; Returns: string[]
                           },
"notifications_due":
{ Args: { "p_now"?: string }; Returns: string[]
                           },
"open_report_count":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"open_reports":
{ Args: Record<PropertyKey, never>; Returns: {
              "author_name": string,"content_text": string,"edited_at": string,"event_id": string,"first_reported_at": string,"org_name": string,"reports": Json,"written_at": string
            }[]
                           },
"org_directory":
{ Args: { "p_org": string }; Returns: {
              "avatar_path": string,"display_name": string,"is_employee": boolean,"role": string,"user_id": string
            }[]
                           },
"org_has_planning":
{ Args: { "p_org": string }; Returns: boolean
                           },
"org_has_project_fields":
{ Args: { "p_org": string }; Returns: boolean
                           },
"org_invitation_by_link":
{ Args: { "p_token": string }; Returns: {
              "email": string,"invited_by_name": string,"mine": boolean,"org_name": string,"role": string,"state": string
            }[]
                           },
"org_invitation_token":
{ Args: { "p_id": string }; Returns: string
                           },
"org_leaving":
{ Args: { "p_org": string }; Returns: {
              "avatar_path": string,"display_name": string,"ends_on": string,"leaving": boolean,"open_cases": number,"user_id": string
            }[]
                           },
"org_people":
{ Args: { "p_org": string }; Returns: {
              "address": string,"avatar_path": string,"display_name": string,"employment": string,"expired": boolean,"invitation_id": string,"invited_at": string,"invited_email": string,"leaving": boolean,"role": string,"user_id": string
            }[]
                           },
"own_org":
{ Args: { "p_user": string }; Returns: string
                           },
"participants_of":
{ Args: { "p_cases": (string)[] }; Returns: (string)[]
                           },
"person_card":
{ Args: { "p_org": string,"p_user": string }; Returns: {
              "avatar_path": string,"display_name": string,"email": string,"own_org_name": string,"user_id": string
            }[]
                           },
"person_cards":
{ Args: { "p_org": string,"p_users": (string)[] }; Returns: {
              "avatar_path": string,"display_name": string,"own_org_name": string,"relation": string,"user_id": string
            }[]
                           },
"planning_load":
{ Args: { "p_org"?: string,"p_user": string }; Returns: {
              "case_id": string,"due_date": string,"owner_is_personal": boolean,"owner_org_id": string,"owner_org_name": string,"pool_org": string,"priority": number,"project_id": string,"project_title": string,"remaining_minutes": number,"start_date": string,"title": string
            }[]
                           },
"planning_org":
{ Args: { "p_user": string }; Returns: string
                           },
"planning_people":
{ Args: { "p_org": string }; Returns: {
              "display_name": string,"is_own": boolean,"role": string,"user_id": string
            }[]
                           },
"planning_time":
{ Args: { "p_from": string,"p_org"?: string,"p_to": string,"p_user": string }; Returns: {
              "day": string,"effective": number,"engagement_id": string,"minutes": number,"org_id": string,"wanted": number
            }[]
                           },
"post_message":
{ Args: { "p_case": string,"p_files"?: (string)[],"p_id": string,"p_json"?: Json,"p_parent"?: string,"p_text": string,"p_visible": (string)[] }; Returns: undefined
                           },
"process_ended_engagements":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"project_fields":
{ Args: { "p_project": string }; Returns: Json
                           },
"propose_engagement_by_email":
{ Args: { "p_email": string,"p_ends": string,"p_minutes": (number)[],"p_org": string,"p_starts": string,"p_week1_start": string,"p_weeks": number }; Returns: string
                           },
"propose_engagements":
{ Args: { "p_admin_contact": boolean,"p_email": string,"p_lender": string,"p_name": string,"p_org": string,"p_rows": Json }; Returns: string
                           },
"purge_event":
{ Args: { "p_event": string,"p_reason"?: string }; Returns: undefined
                           },
"refresh_case_access":
{ Args: { "p_case_id": string }; Returns: undefined
                           },
"remove_address":
{ Args: { "p_identity": string }; Returns: undefined
                           },
"remove_attachment":
{ Args: { "p_case": string,"p_file": string }; Returns: undefined
                           },
"remove_day_adjustment":
{ Args: { "p_day": string,"p_user": string }; Returns: undefined
                           },
"remove_days_off":
{ Args: { "p_from": string,"p_to": string,"p_user": string }; Returns: undefined
                           },
"remove_engagement":
{ Args: { "p_id": string }; Returns: undefined
                           },
"remove_org_days_off":
{ Args: { "p_from": string,"p_org": string,"p_to": string }; Returns: undefined
                           },
"remove_participant":
{ Args: { "p_case": string,"p_user": string }; Returns: undefined
                           },
"report_event":
{ Args: { "p_event": string,"p_reason": string }; Returns: undefined
                           },
"return_case_move":
{ Args: { "p_move": string }; Returns: undefined
                           },
"save_engagement":
{ Args: { "p_ends": string,"p_id": string,"p_minutes": (number)[],"p_org": string,"p_starts": string,"p_user": string,"p_week1_start": string,"p_weeks": number }; Returns: string
                           },
"save_revision":
{ Args: { "e": Omit<Database["public"]['Tables']["case_events"]['Row'], Database["public"]['Tables']["case_events"]['ComputedFields']>,"p_change": string }; Returns: undefined
                           },
"se_holidays":
{ Args: { "p_year": number }; Returns: {
              "code": string,"day": string,"is_eve": boolean
            }[]
                           },
"search_cases":
{ Args: { "p_limit"?: number,"p_q": string }; Returns: {
              "due_date": string,"id": string,"kind": string,"parent_case_id": string,"rank": number,"root_case_id": string,"status": string,"title": string,"title_hit": boolean
            }[]
                           },
"search_posts":
{ Args: { "p_limit"?: number,"p_q": string }; Returns: {
              "actor_id": string,"actor_name": string,"case_id": string,"case_title": string,"content_text": string,"created_at": string,"event_id": string,"is_private": boolean,"parent_event_id": string
            }[]
                           },
"search_query":
{ Args: { "p_q": string }; Returns: unknown
                           },
"set_address_org":
{ Args: { "p_identity": string,"p_org": string }; Returns: undefined
                           },
"set_case_field":
{ Args: { "p_case": string,"p_key": string,"p_value": Json }; Returns: undefined
                           },
"set_case_helper":
{ Args: { "p_case": string,"p_minutes": number,"p_org"?: string,"p_user": string }; Returns: undefined
                           },
"set_day_adjustment":
{ Args: { "p_day": string,"p_minutes": number,"p_user": string }; Returns: undefined
                           },
"set_days_off":
{ Args: { "p_from": string,"p_kind": string,"p_minutes": number,"p_note": string,"p_to": string,"p_user": string }; Returns: undefined
                           },
"set_employer_time":
{ Args: { "p_minutes": (number)[],"p_org": string,"p_user": string,"p_week1_start": string,"p_weeks": number }; Returns: undefined
                           },
"set_engagement_address":
{ Args: { "p_email": string,"p_id": string }; Returns: undefined
                           },
"set_engagement_name":
{ Args: { "p_id": string,"p_name": string }; Returns: undefined
                           },
"set_home_org":
{ Args: { "p_org": string }; Returns: undefined
                           },
"set_member_role":
{ Args: { "p_org": string,"p_role": string,"p_user": string }; Returns: undefined
                           },
"set_my_avatar":
{ Args: { "p_path": string }; Returns: string
                           },
"set_my_employment":
{ Args: { "p_license": string,"p_primary": string }; Returns: undefined
                           },
"set_my_name":
{ Args: { "p_first": string,"p_last": string }; Returns: undefined
                           },
"set_org_days_off":
{ Args: { "p_from": string,"p_label": string,"p_minutes": number,"p_org": string,"p_to": string }; Returns: undefined
                           },
"set_project_fields":
{ Args: { "p_fields": Json,"p_project": string }; Returns: Json
                           },
"set_topic_resolved":
{ Args: { "p_resolved": boolean,"p_topic": string }; Returns: undefined
                           },
"set_work_cycle":
{ Args: { "p_minutes": (number)[],"p_user": string,"p_week1_start": string,"p_weeks": number }; Returns: undefined
                           },
"start_planning_trial":
{ Args: { "p_org": string }; Returns: string
                           },
"subcase_assignees":
{ Args: { "p_case": string }; Returns: {
              "case_id": string,"display_name": string,"is_erased": boolean,"user_id": string
            }[]
                           },
"suggest_invite_role":
{ Args: { "p_case": string,"p_email": string }; Returns: string
                           },
"sync_inbox_rows":
{ Args: { "p_case_ids": (string)[],"p_users": (string)[] }; Returns: undefined
                           },
"sys_cancel_invitation":
{ Args: { "p_id": string }; Returns: undefined
                           },
"sys_create_org":
{ Args: { "p_is_demo"?: boolean,"p_name": string,"p_plan": string }; Returns: string
                           },
"sys_invite_admin":
{ Args: { "p_email": string,"p_org": string }; Returns: string
                           },
"sys_open_invitations":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"email": string,"expired": boolean,"id": string,"org_id": string,"role": string
            }[]
                           },
"sys_org_members":
{ Args: { "p_org": string }; Returns: {
              "avatar_path": string,"display_name": string,"email": string,"employment": string,"leaving": boolean,"role": string,"user_id": string
            }[]
                           },
"sys_orgs":
{ Args: Record<PropertyKey, never>; Returns: {
              "admins": Json,"created_at": string,"id": string,"is_demo": boolean,"licenses": number,"members": number,"name": string,"plan_tier": string,"price_per_user_ore": number
            }[]
                           },
"sys_set_admin":
{ Args: { "p_admin": boolean,"p_email": string,"p_org": string }; Returns: undefined
                           },
"sys_update_org":
{ Args: { "p_org": string,"p_plan": string,"p_price_per_user_ore": number }; Returns: undefined
                           },
"team_add_subcase":
{ Args: { "p_assignee": string,"p_due"?: string,"p_org": string,"p_parent": string,"p_remaining"?: number,"p_title": string }; Returns: string
                           },
"team_case":
{ Args: { "p_case": string,"p_org": string }; Returns: {
              "assignee_id": string,"due_date": string,"has_access": boolean,"helpers": Json,"id": string,"kind": string,"priority": number,"project_title": string,"remaining_minutes": number,"start_date": string,"status": string,"title": string
            }[]
                           },
"team_create_project":
{ Args: { "p_members": (string)[],"p_org": string,"p_owner": string,"p_title": string }; Returns: string
                           },
"team_load":
{ Args: { "p_org": string }; Returns: {
              "case_id": string,"due_date": string,"is_own": boolean,"owner_org_id": string,"owner_org_name": string,"pool_org": string,"priority": number,"project_id": string,"project_title": string,"remaining_minutes": number,"start_date": string,"title": string,"user_id": string
            }[]
                           },
"team_members":
{ Args: { "p_org": string }; Returns: {
              "is_own": boolean,"user_id": string
            }[]
                           },
"team_people":
{ Args: { "p_org": string }; Returns: {
              "display_name": string,"is_own": boolean,"user_id": string
            }[]
                           },
"team_post_message":
{ Args: { "p_case": string,"p_org": string,"p_text": string }; Returns: string
                           },
"team_time":
{ Args: { "p_from": string,"p_org": string,"p_to": string }; Returns: {
              "day": string,"effective": number,"minutes": number,"org_id": string,"org_name": string,"user_id": string,"wanted": number
            }[]
                           },
"team_update_case":
{ Args: { "p_assignee": string,"p_case": string,"p_due": string,"p_org": string,"p_remaining": number }; Returns: undefined
                           },
"thread_page":
{ Args: { "p_before_at"?: string,"p_before_id"?: string,"p_case": string,"p_limit"?: number }; Returns: {
              "actor_email": string,"actor_id": string,"content_json": Json,"content_text": string,"converted_case_id": string,"created_at": string,"deleted_at": string,"deleted_by": string,"edited_at": string,"event_type": string,"id": string,"item_at": string,"metadata": Json,"parent_event_id": string,"reply_count": number,"resolved_at": string,"resolved_by": string,"visible_to_user_ids": (string)[]
            }[]
                           },
"topic_to_subcase":
{ Args: { "p_title": string,"p_topic": string }; Returns: string
                           },
"usable_uploads":
{ Args: { "p_case": string,"p_files": (string)[] }; Returns: boolean
                           },
"user_locale":
{ Args: { "p_user": string }; Returns: string
                           },
"valid_email":
{ Args: { "p_email": string }; Returns: boolean
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
