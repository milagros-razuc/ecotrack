# Contract: Device Shadow MQTT

## Desired

Topic:

`ecotrack/{cliente}/{dispositivo}/shadow/desired`

The backend publishes retained QoS 1:

```json
{
  "key": "measurement_interval",
  "value": 30,
  "version": 4,
  "updatedAt": "2026-11-18T20:00:00Z"
}
```

ACL:

- The backend may publish.
- The matching device may subscribe/read.
- The matching device may not publish.
- Other devices may neither read nor publish.

On device deactivation or reassignment, the backend publishes an empty retained
payload to this topic. The empty payload removes the old desired snapshot and
must not be interpreted as a valid interval:

```json
{}
```

## Reported

Topic:

`ecotrack/{cliente}/{dispositivo}/shadow/reported`

The device publishes:

```json
{
  "key": "measurement_interval",
  "value": 30,
  "version": 4,
  "result": "applied",
  "reportedAt": "2026-11-18T20:00:01Z"
}
```

Reject report:

```json
{
  "key": "measurement_interval",
  "value": 5,
  "version": 4,
  "result": "rejected",
  "reason": "fuera_de_rango",
  "reportedAt": "2026-11-18T20:00:01Z"
}
```

ACL:

- The matching device may publish.
- The backend may subscribe/read.
- The device may not subscribe to/rewrite reported for another device.
- The backend does not publish reported.

## Ordering rules

- A report only syncs if `version` equals the current desired version.
- Old versions are ignored for synchronization.
- Duplicate reports are idempotent.
- Invalid JSON or schema fails closed and is logged, not persisted.
- Reports from inactive or reassigned devices are ignored.
