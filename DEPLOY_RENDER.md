# Déployer cet add-on sur Render (gratuit) — pour l'utiliser sur la TV

But : obtenir une adresse `https://...onrender.com` qui tourne 24h/24,
à installer dans Stremio sur la TV. Le PC n'a plus besoin de rester allumé.

> GitHub ne fait pas tourner l'add-on, il héberge juste le code.
> Render lit le code depuis GitHub et fait tourner le serveur.
> Il faut donc les deux : un compte GitHub + un compte Render (gratuits).

## Étape 1 — Mettre le code sur GitHub (10 min)

1. Crée un compte sur https://github.com si tu n'en as pas, puis connecte-toi.
2. En haut à droite, `+` → **New repository**.
   - Repository name : `stremio-dual-subtitles-subdl` (ou autre)
   - **Public** (Render gratuit lit les repos publics ; un repo privé marche
     aussi si tu connectes ton compte GitHub à Render, mais public est plus simple)
   - Ne coche rien d'autre, clique **Create repository**.
3. Sur la page du repo vide, clique **uploading an existing file**.
4. Glisse-dépose **tout le contenu** du dossier `stremio-dual-subtitles-subdl`
   (tous les fichiers, y compris `render.yaml`, `package.json`, `server.js`).
   - Ne mets **jamais** ton fichier `.env` : il contient ta clé SubDL.
     Vérifie que `.env` n'est pas dans les fichiers envoyés.
     (Il n'est pas dans le ZIP fourni : le ZIP ne contient pas de `.env`.)
5. Clique **Commit changes**.

## Étape 2 — Déployer sur Render

1. Crée un compte sur https://render.com (tu peux te connecter avec GitHub).
2. Dans le tableau de bord Render : **New +** → **Blueprint**.
3. Connecte GitHub si demandé, choisis ton repo
   `stremio-dual-subtitles-subdl`, clique **Connect**.
4. Render lit `render.yaml` et te montre le service `stremio-dual-subtitles`
   (plan Free). Il va te demander les variables d'environnement :
   - **`SUBDL_API_KEY`** : colle **ta** clé SubDL (la même que dans ton `.env`
     local). Sans elle, le vietnamien manquant sur OpenSubtitles ne sera
     pas récupéré — l'add-on reviendra à OpenSubtitles seul.
   - `ANALYTICS_SECRET` : mets un mot de passe au hasard (protège `/stats`).
   - `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` : laisse vide.
5. Clique **Apply** / **Deploy**. Le premier déploiement prend quelques minutes
   (`npm ci`, puis `npm start`).
6. Quand le statut est **Live**, Render te donne l'adresse, du type :
   `https://stremio-dual-subtitles-xxxx.onrender.com`
   (le suffixe varie ; c'est ton adresse à toi, pas celle de l'auteur).

## Étape 3 — Vérifier que ça marche

Dans ton navigateur, ouvre :

```
https://TON-ADRESSE.onrender.com/health
```

Tu dois voir `{"status":"ok","version":"1.2.0",...}`.

Puis teste les sous-titres, toujours dans le navigateur :

```
https://TON-ADRESSE.onrender.com/Vietnamese%20%5Bvie%5D%7CFrench%20%5Bfre%5D/subtitles/series/tt36458668:1:1.json
```

Tu dois voir une piste `"Dual (VIE+FRE) - Vietnamese + French"`.
Si tu vois `{"subtitles":[]}`, c'est que `SUBDL_API_KEY` n'est pas bien
renseignée sur Render : va dans Render → ton service → **Environment**,
vérifie la clé, puis **Manual Deploy → Deploy latest commit** (la clé
n'est lue qu'au démarrage, comme en local).

## Étape 4 — Installer sur la TV

1. Sur la TV, dans Stremio, va dans **Addons**.
2. Colle cette adresse (remplace par la tienne) :

```
https://TON-ADRESSE.onrender.com/Vietnamese%20%5Bvie%5D%7CFrench%20%5Bfre%5D/manifest.json
```

3. Installe, puis lance *Dead End Job* S01E01 et choisis **Dual (VIE+FRE)**
   sous Tiếng Việt.

> Remarque : en https, le bouton « Install to Stremio » de la page
> `/configure` fonctionne normalement. C'est seulement en `http://localhost`
> qu'il fallait coller le lien à la main.

## Limites du plan gratuit Render

- Le service **s'endort après ~15 min sans trafic** : la première ouverture
  (ou la première lecture) peut mettre ~30 secondes à se réveiller, ensuite
  c'est normal. Ce n'est pas un bug.
- 750 heures gratuites par mois : largement assez pour un seul service
  qui tourne en continu.
- Si tu regardes beaucoup, le cache de 6 h sur les sous-titres limite les
  appels à OpenSubtitles / SubDL.

## Ce qui a été changé dans ce fork pour Render

- `render.yaml` : `EXTERNAL_URL` retiré (le serveur détecte tout seul son
  adresse Render, sinon les liens pointaient vers l'instance de l'auteur) ;
  `SUBDL_API_KEY` ajoutée en variable à remplir au déploiement.
- Rien d'autre ne change : même code, même fallback SubDL, même
  configuration vietnamien en haut / français en dessous.
