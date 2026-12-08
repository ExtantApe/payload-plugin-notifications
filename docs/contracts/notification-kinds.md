# Notification kinds

`config.custom.notificationKinds` holds the notification kinds contributed by plugins. A kind defines the text of an in-site notice and can provide an email copy.

## Registration

The host passes its kinds in the `kinds` option to `notificationsPlugin`. That option defaults to an empty map. Another plugin appends an entry to `config.custom.notificationKinds` in its config function. It can register without importing the notifications plugin. Keep any entries already in the array. The registry can be omitted.

## Entry shape

```ts
type Params = Record<string, string>

type NotificationKind = {
  text: (params: Params, ctx: { locale?: string }) => string
  email?: (
    params: Params,
    ctx: { locale?: string; link: string },
  ) => { subject: string; text: string } | null
  emailByDefault?: boolean
  priority?: 'high' | 'normal' | 'low'
  group?: string
  required?: boolean
}

type KindRegistration = {
  owner: string
  kinds: Record<string, NotificationKind>
}
```

- `owner` identifies the contributor in error messages. At runtime a missing or null owner becomes `a plugin`. Other values are converted to strings.
- `kinds` maps kind keys to definitions. Use the key when calling `notify`.
- `text` returns the notice text when someone reads their list. Both callbacks receive string params and may receive a locale.
- `email` returns a subject and plain-text body at send time. It also receives the resolved link. Omit it to disable email for the kind. Returning `null` skips that email.
- `emailByDefault` defaults to on. Only an explicit `false` makes the default off. A saved preference can override this default.
- `priority` defaults to `normal`. The queue sends higher priorities first.
- `group` gives email-capable kinds a shared preference switch. With no group or an empty group string, the preference is per kind.
- `required` defaults to off. When true, the kind bypasses both the person's all-email switch and the per-kind or group switch. The usual delivery checks and the site's sender still apply.

## Validation and timing

The plugin builds the combined registry in Payload's `onInit` hook, after config plugins have run and before calling the previous `onInit`. It reads the host's kinds first under the owner name `the site`. It then reads the contributions in array order. Later calls use the merged map cached for that Payload config object. Adding registry entries after initialization has no effect on that map.

A defined registry must be an array. A kind must have a callable `text`. A supplied `priority` must be one of the listed values. A duplicate kind key normally throws an error naming both owners, even when their names match. Each of these validation errors stops initialization.

A null array member or one without a `kinds` map contributes nothing. Registration leaves the other optional fields and callback return values unchecked.

The duplicate check treats an empty owner string as absent. A later registration can overwrite a kind with that owner. The check also uses a plain object, so inherited names such as `toString` can be rejected as duplicates on their first registration.

## Example

In the contributing plugin's config function, append an entry.

```ts
config.custom = {
  ...config.custom,
  notificationKinds: [
    ...(config.custom?.notificationKinds ?? []),
    {
      owner: 'kit-plugin',
      kinds: {
        'kit-ready': {
          text: (params: Record<string, string>) => `Kit ${params.code} is ready.`,
        },
      },
    },
  ],
}
```
