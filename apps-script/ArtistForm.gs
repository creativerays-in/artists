/**
 * CRES – Artist Entry Form (step 1: create the form)
 * --------------------------------------------------
 * Paste into a NEW standalone Apps Script project (script.google.com → New project),
 * then run createArtistForm() once. It creates:
 *   1. Google Form "CRES – Artist Entry"
 *   2. A responses sheet "CRES – Artist Form Responses" (separate from the master sheet)
 * Links to both are printed in the Execution log.
 *
 * Questions follow the columns of "Artist sheet to be updated", so a later step can
 * copy each response into the right tab (Emcee / Singer & Band / Standup / ...).
 * "Show to client" is NOT in the form – the team ticks it in the master sheet after review.
 */

const FORM_TITLE = 'CRES – Artist Entry';
const RESPONSES_SHEET_NAME = 'CRES – Artist Form Responses';

// Must match the tab names in "Artist sheet to be updated"
const CATEGORIES = ['Emcee', 'Singer & Band', 'Standup', 'Dance Acts', 'Motivational Speakers', 'Other Acts'];
const LANGUAGES = ['Hindi', 'English', 'Marathi', 'Gujarati', 'Punjabi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali'];

function createArtistForm() {
  const form = FormApp.create(FORM_TITLE)
    .setDescription('Add a new artist to the CRES artist database. Fields marked * are required.\n' +
      'Contact details, cost and remarks stay internal – they are never shown to clients.')
    .setCollectEmail(true)             // records which team member added the artist
    .setAllowResponseEdits(true)
    .setProgressBar(true)
    .setConfirmationMessage('Thanks! The artist has been added. The team will review it before it goes on the client portal.');
  try { form.setRequireLogin(true); } catch (e) {}   // CRES Google accounts only (Workspace)

  /* ---------- Section 1: Basic details ---------- */
  form.addSectionHeaderItem().setTitle('Basic details');

  form.addListItem().setTitle('Category').setHelpText('Decides which tab of the artist sheet this goes to.')
    .setChoiceValues(CATEGORIES).setRequired(true);

  form.addTextItem().setTitle('Artist / Act name')
    .setHelpText('Exact spelling as the artist uses it, e.g. "Jubin Nautiyal", "The Kings United Dance Troupe".')
    .setRequired(true);

  form.addTextItem().setTitle('Company / Band name').setHelpText('Leave blank if not applicable.');

  form.addTextItem().setTitle('City / Location').setHelpText('Base city, e.g. Mumbai, Delhi, Goa.').setRequired(true);

  form.addMultipleChoiceItem().setTitle('Gender').setChoiceValues(['Male', 'Female', 'Group']).showOtherOption(true).setRequired(true);

  form.addCheckboxItem().setTitle('Languages').setHelpText('Languages the artist performs / hosts in.')
    .setChoiceValues(LANGUAGES).showOtherOption(true);

  form.addTextItem().setTitle('Category (specific)')
    .setHelpText('Type of act, e.g. "Corporate emcee", "5-piece live band", "Bollywood dance troupe", "Clean comedy".');

  /* ---------- Section 2: Contact (internal only) ---------- */
  form.addPageBreakItem().setTitle('Contact details (internal only)')
    .setHelpText('Never shown to clients.');

  const phone = FormApp.createTextValidation().requireTextMatchesPattern('^[+0-9 ()-]{8,20}$')
    .setHelpText('Enter a valid phone number (digits, spaces, + allowed).').build();
  form.addTextItem().setTitle('Artist contact number').setValidation(phone);

  form.addTextItem().setTitle('Manager name & number').setHelpText('e.g. "Rahul – 98200 12345". Leave blank if none.');

  const email = FormApp.createTextValidation().requireTextIsEmail().build();
  form.addTextItem().setTitle('Artist / manager email').setValidation(email);

  /* ---------- Section 3: Commercials (internal only) ---------- */
  form.addPageBreakItem().setTitle('Commercials (internal only)')
    .setHelpText('Never shown to clients. The client portal shows only an indicative range (cost + 20%).');

  form.addTextItem().setTitle('Cost range')
    .setHelpText('Artist cost to CRES, e.g. "80k", "2L", "1.5L – 2L". Use k for thousand and L for lakh.');

  form.addParagraphTextItem().setTitle('Remark').setHelpText('Anything the team should know (travel, rider, availability…).');

  /* ---------- Section 4: Profile & media ---------- */
  form.addPageBreakItem().setTitle('Profile & media')
    .setHelpText('Needed for the client portal: an artist shows there only with a photo, a bio and at least 2 videos.');

  form.addParagraphTextItem().setTitle('Bio')
    .setHelpText('4–5 lines: experience (years), type of events, notable shows/clients, awards, TV/OTT work. ' +
      'Professional details only – no personal life or controversy.');

  const urlCheck = FormApp.createParagraphTextValidation().requireTextContainsPattern('https?://')
    .setHelpText('Paste at least one link starting with http.').build();
  form.addParagraphTextItem().setTitle('Video links')
    .setHelpText('YouTube or Google Drive links – ONE link per line, minimum 2.').setValidation(urlCheck);

  form.addTextItem().setTitle('Instagram').setHelpText('Official handle or profile link only (no fan pages).');
  form.addTextItem().setTitle('YouTube channel').setHelpText('Official channel link.');
  form.addTextItem().setTitle('Website');

  // NOTE: Apps Script cannot create a "File upload" question.
  // Add it by hand after running this (see instructions): title "Photo", 1 file, Image only, max 10 MB.

  /* ---------- Responses sheet ---------- */
  const ss = SpreadsheetApp.create(RESPONSES_SHEET_NAME);
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());

  Logger.log('Form (edit):      ' + form.getEditUrl());
  Logger.log('Form (share):     ' + form.getPublishedUrl());
  Logger.log('Responses sheet:  ' + ss.getUrl());
  PropertiesService.getScriptProperties().setProperties({ FORM_ID: form.getId(), RESPONSES_ID: ss.getId() });
}
