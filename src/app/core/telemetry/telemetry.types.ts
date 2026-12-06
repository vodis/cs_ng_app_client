export type TelemetryLoginEventName = 'auth.login' | 'account.login.passkey';

export type TelemetryEventName =
  | TelemetryLoginEventName
  | 'page.view'
  | 'wallet.connect'
  | 'account.passkey.link'
  | 'swap.quote'
  | 'deposit.started'
  | 'withdrawal.started';

export type TelemetryStatus =
  | 'attempted'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

/** Only these small string properties are ever sent. */
export type TelemetryProperties = Partial<
  Record<'route' | 'network' | 'wallet_type' | 'error_category', string>
>;

export type TelemetryEvent = {
  eventId: string;
  eventName: TelemetryEventName;
  source: 'app-client';
  status: TelemetryStatus;
  occurredAt: string;
  anonymousId: string;
  metadata: TelemetryProperties;
};

export type TelemetryBatch = { events: TelemetryEvent[] };
