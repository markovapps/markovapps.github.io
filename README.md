## Getting Started

### Run the development server:

```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Update app-ads.txt
```shell
# platform.cas.ai -> Applications → APP-ADS status → Full file -> download to the `app-ads.txt/`  
npm run app-ads:publish   # update → commit → release → clean app-ads.txt/
```


## 📝 Deploy to GitHub Pages

### Deploy manually (currently configured)

In github repo setting enable Source: Deploy from brunch "gh-pages"

```bash
# build & deploy
npm run release # build & deploy

# generate output folder
npm run build

# push to gh-pages branch. 
npm run deploy
```

### Deploy with pipelines (doesn't work)

1. in nextjs.yaml uncomment branches: ["master"]
2. In github repo setting enable Source: Git hub account
3. Commit and push `master` brunch

## Dependencies

```shell
# check for updates
npx npm-check-updates -u
```