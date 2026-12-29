# Connect The Inquiry Form

Visitors can expand **Review Answers** or submit directly. **Submit Inquiry** sends only the current branch and shared answers. It does not open a new tab.

For confirmed delivery, connect the Google Apps Script receiver below. It saves a new response to the existing form and returns a matching receipt. The form owner authorizes the deployment once.

With an empty `data-submit-url`, the site sends a best-effort POST to the published Google Form. Its multipage submission format is undocumented and acceptance has not been verified. The [browser’s opaque response](https://developer.mozilla.org/en-US/docs/Web/API/Request/mode) cannot distinguish receipt from a Google validation error. The site therefore keeps the draft, reports that delivery is unconfirmed and suppresses an identical repeat after an opaque result. It never automatically sends to a second endpoint.

## One-Time Setup

1. Open the existing TheDoShoots inquiry form **in edit mode** with its owner account. Choose **More → Apps Script**. [Google’s bound script instructions](https://developers.google.com/apps-script/guides/bound)
2. Paste [Code.gs](Code.gs) into the script editor and save. Keep any other scripts intact. If there is already a web app with a `doGet` or `doPost` function, reconcile those handlers before deploying.
3. Set the project time zone to Los Angeles in **Project Settings**. Select **setup** and click **Run**. Review the requested permissions. Setup checks the form ID, question types and required fields, then stores the internal form ID in script properties. It does not read, edit or submit responses.
4. Choose **Deploy → New Deployment → Web App**. Run as the owner and allow **Anyone**, including signed-out visitors. Deploy and copy the URL ending in `/exec`. [Google’s web app deployment guide](https://developers.google.com/apps-script/guides/web)
5. Open that URL in a signed-out window. A ready endpoint returns JSON with `"ok":true`. This GET check never submits an inquiry. If you see a login page or an error, check the deployment permissions and setup.
6. Set the empty `data-submit-url` attribute on `#contact-form` in [contact.html](../../contact.html) to the full HTTPS web app URL. Keep the existing form action for visitors without JavaScript. Rebuild the site to pick up the change.

## Verification And Operation

- Preview a draft with **Review Answers**. The primary **Submit Inquiry** button sends immediately, including when the preview is collapsed. Do not click it with test data on the live site.
- Run `npm test` and `node scripts/browser-contact-inquiry.mjs` against the local preview. The tests use an in-memory Forms substitute and intercepted browser requests. They cannot verify production delivery.
- The URL is public. The receiver validates the allowed fields, branch, required answers, choices and dates. It stores only a random request ID in a short-lived cache for retry protection. Google can evict cache entries early, so duplicate suppression is best effort.
- A matching positive receipt triggers confirmation. Unconfirmed attempts retain the draft. Requests send answers as a POST body. No access token or editor URL belongs in the webpage.
- Google documents that [script submissions do not fire installable form-submit triggers](https://developers.google.com/apps-script/guides/triggers/installable). Check any notification automation separately.
- When changing Google Form sections, keep the branch page numbers in contact.html aligned with Google Forms. When replacing a question, update the entry ID on the site and both IDs in Code.gs, rerun setup and deploy a new version of the web app. Reuse the existing deployment to keep the URL stable.
