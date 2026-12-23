# Phase 2 local account setup

The website and API run on your computer. Supabase hosts the test database and verifies identities. Use a fresh project and test data for the first run.

## Create the Supabase project

1. Open the [Supabase dashboard](https://supabase.com/dashboard) and select **New project**. Name it `osmiumvault-dev`, select a nearby region, and save the database password in your password manager.
2. Open **Connect** in the project. Copy the **Session pooler** Postgres URL on port 5432. Replace the password placeholder with your database password and percent-encode any reserved characters in the password. Also copy the **Project URL** and **publishable key** from the project's API connection details. [Supabase connection instructions](https://supabase.com/docs/guides/database/connecting-to-postgres)
3. In the repository root, copy `.env.example` to `.env` if it does not exist. Set these values.

```dotenv
PORT=3001
DATABASE_URL=YOUR_SESSION_POOLER_CONNECTION_STRING
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
WEB_ORIGIN=http://localhost:3000
```

4. In **Authentication → URL Configuration**, set the Site URL to `http://localhost:3000` and add `http://localhost:3000/login` to **Redirect URLs**. Under **Authentication → Sign In / Providers**, check that Email is enabled. Keeping confirmation enabled lets you test the signup email before signing in. [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls)

## Register Google sign-in

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Create or select a Google Cloud project for OsmiumVault. Complete **Branding** with an app name, support email, and developer contact email.
2. Under **Audience**, choose **External** for a personal Google account. While the project is in testing, add your Google email under **Test users** if the console offers that section.
3. Under **Clients**, create a client of type **Web application**. Add `http://localhost:3000` to **Authorized JavaScript origins**. Enter the origin without a path or trailing slash.
4. In Supabase go to **Authentication → Sign In / Providers → Google** and copy the callback URL shown there. Add it under **Authorized redirect URIs** in the Google client. It usually looks like `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`.
5. Copy the Web client ID and client secret from Google. Enable Google in Supabase, enter both values, and save. Keep nonce validation enabled. [Supabase Google setup and nonce guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
6. In the frontend folder, copy `.env.example` to `.env.local` if it does not exist. Enter the public client ID there. Keep the Google client secret in Supabase.

```dotenv
NEXT_PUBLIC_VAULT_API_URL=http://127.0.0.1:3001
NEXT_PUBLIC_GOOGLE_CLIENT_ID=YOUR_WEB_CLIENT_ID.apps.googleusercontent.com
```

## Run the website and API

From the repository root, apply migrations to the new database and start the API.

```powershell
npm.cmd run migrate
npm.cmd run dev
```

The migrations create OsmiumVault tables under `osmiumvault`. Supabase's own `vault` schema is left in place. If an earlier run failed with PostgreSQL `42P06` while creating `vault` on a fresh project, rerun the corrected migration, then restart the API if it is running without watch mode. Check [API readiness](http://127.0.0.1:3001/ready) before testing sign-in. The `/health` endpoint only confirms the HTTP process is running.

In a second terminal, start Next.js from the repository root.

```powershell
Set-Location frontend
npm.cmd run dev
```

Restart Next.js after changing `frontend/.env.local`. Use `localhost` in the browser throughout this setup so the origin matches Google and the API.

1. Open [local signup](http://localhost:3000/signup) and create an account. If prompted, confirm the address through email before signing in.
2. After signing out, open [local login](http://localhost:3000/login) and choose **Continue with Google**. Use the Google account configured for testing.
3. Save a memory through the API or a connected tool scoped to this account. Reload [My vault](http://localhost:3000/vault) and expand the memory to see its contents.
4. Sign out and open My vault again. It should send you back to login.

If the Google button is unavailable, check the frontend public ID and restart Next.js. If Google rejects the browser origin, check the address bar against Google's Authorized JavaScript origins. If the credential reaches the site but sign-in fails, check that Google is enabled in Supabase and that both places have the same Web client ID.

### Add a test memory through the API

For a confirmed email/password account, run this in PowerShell 7 while the API is running. Use the same email account in My vault. The prompt masks your password and the commands leave the access token out of the output.

```powershell
$vaultApi = 'http://127.0.0.1:3001/v1'
$vaultCredentials = @{
  email = Read-Host 'Confirmed signup email'
  password = Read-Host 'Vault password' -MaskInput
}
try {
  $vaultLogin = Invoke-RestMethod "$vaultApi/auth/login" -Method Post -ContentType 'application/json' -Body ($vaultCredentials | ConvertTo-Json)
  $vaultHeaders = @{ Authorization = 'Bearer ' + $vaultLogin.session.access_token }
  $vaultCollection = Invoke-RestMethod "$vaultApi/collections" -Method Post -Headers $vaultHeaders -ContentType 'application/json' -Body (@{ name = 'Phase 2 test ' + (Get-Date -Format 'yyyyMMdd-HHmmss') } | ConvertTo-Json)
  $vaultMemory = @{
    collectionId = $vaultCollection.id
    title = 'My first saved memory'
    content = 'The signed-in workspace can retrieve this record from Postgres.'
    tags = @('phase-2')
  }
  Invoke-RestMethod "$vaultApi/memories" -Method Post -Headers $vaultHeaders -ContentType 'application/json' -Body ($vaultMemory | ConvertTo-Json) | Select-Object id, title
} finally {
  if ($vaultHeaders) {
    Invoke-RestMethod "$vaultApi/auth/logout" -Method Post -Headers $vaultHeaders | Out-Null
  }
  Remove-Variable vaultCredentials, vaultLogin, vaultHeaders -ErrorAction SilentlyContinue
}
```

## Run the local fixture again

Install Playwright Chromium in the frontend or set `CHROME_PATH` to the local executable. From the frontend directory, build with the fixture client ID.

```powershell
$env:NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'fixture.apps.googleusercontent.com'
npm.cmd run build
Remove-Item Env:NEXT_PUBLIC_GOOGLE_CLIENT_ID
```

From the root run `node --import tsx test/website-auth.mjs`. It uses the real Express API, Vault service, and migrations in embedded Postgres. Google and Supabase responses are supplied by the fixture. Rebuild normally afterward to restore the regular site configuration.
