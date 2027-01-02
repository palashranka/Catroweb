import '@material/web/select/outlined-select.js'
import '@material/web/select/select-option.js'
import { SnackbarDuration, showSnackbar } from '../Layout/Snackbar'
import { showCustomTopBarTitle } from '../Layout/TopBar'
import { ProjectEditorDialog } from './ProjectEditorDialog'
import { DIALOG } from './ProjectEditorModel'

export function ProjectEditor(projectDescriptionCredits, programId, model) {
  this.body = document.body
  this.editTextUI = document.getElementById('edit-text-ui')
  this.saveButton = document.getElementById('edit-submit-button')

  this.languageSelect = document.querySelector('#edit-language-selector')

  this.closeEditorDialog = new ProjectEditorDialog(
    projectDescriptionCredits.dataset.transCloseEditorPrompt,
    projectDescriptionCredits.dataset.transSave,
    projectDescriptionCredits.dataset.transDiscard,
  )

  this.confirmDeleteDialog = new ProjectEditorDialog(
    projectDescriptionCredits.dataset.transConfirmDelete,
    projectDescriptionCredits.dataset.transCancel,
    projectDescriptionCredits.dataset.transDelete,
  )

  this.saveButton.addEventListener('click', model.save)

  this.deleteButton = document.getElementById('edit-delete-button')
  this.deleteButton.addEventListener('click', model.deleteTranslation)

  this.machineTranslationButton = document.getElementById('edit-machine-translation-button')
  this.machineTranslationButton.addEventListener('click', model.prefillWithMachineTranslation)
  model.setOnMachineTranslationFailed(() => {
    showSnackbar(
      '#share-snackbar',
      projectDescriptionCredits.dataset.transMachineTranslationFailed,
      SnackbarDuration.error,
    )
  })

  if (this.languageSelect) {
    this.languageSelect.addEventListener('change', () => {
      if (!this.editTextUI.classList.contains('d-none')) {
        model.setLanguage(this.languageSelect.value)
      }
    })
  }

  Array.from(document.querySelectorAll('#edit-text-ui md-filled-text-field')).forEach((input) => {
    input.addEventListener('input', model.onInput)
  })

  this.show = (navigationCallback, language, showLanguageSelect, showDeleteButton, headerText) => {
    this.navigationCallback = navigationCallback
    this.showLanguageSelect = showLanguageSelect
    this.showDeleteButton = showDeleteButton

    model.show(language)

    const languageSelectElement = document.getElementById('edit-language-selector')
    if (this.showLanguageSelect) {
      languageSelectElement.classList.remove('d-none')
    } else {
      languageSelectElement.classList.add('d-none')
    }

    // Only translations can be pre-filled; the default text is the source.
    this.machineTranslationButton.classList.toggle('d-none', language === 'default')

    this.deleteButton.classList.toggle('d-none', !this.showDeleteButton)

    window.history.pushState(
      { type: 'ProjectEditor', id: programId, full: true },
      document.title,
      '#editor',
    )

    window.addEventListener('popstate', model.popStateHandler)
    showCustomTopBarTitle(headerText, () => {
      window.history.back()
    })

    this.body.classList.add('overflow-hidden')
    this.editTextUI.classList.remove('d-none')
  }

  // region private
  this.close = () => {
    window.removeEventListener('popstate', model.popStateHandler)

    this.editTextUI.classList.add('d-none')

    this.navigationCallback()
  }

  model.setOnLanguageList((languages) => {
    const selected = this.languageSelect.value
    this.languageSelect.innerHTML = ''

    for (const language in languages) {
      const option = document.createElement('md-select-option')
      option.value = language
      option.innerHTML = `<span slot="headline">${languages[language]}</span>`
      this.languageSelect.appendChild(option)
    }
    if (Object.hasOwn(languages, selected)) this.languageSelect.value = selected
  })

  model.setOnDialog((dialog) => {
    switch (dialog) {
      case DIALOG.CLOSE_EDITOR:
        this.closeEditorDialog.show(model.closeEditorResult)
        break
      case DIALOG.CONFIRM_DELETE:
        this.confirmDeleteDialog.show(model.deleteTranslationResult)
        break
    }
  })

  model.setOnButtonEnabled((enabled, { saving, deleting }) => {
    this.saveButton.disabled = !enabled
    this.deleteButton.disabled = saving || deleting
    this.machineTranslationButton.disabled = deleting
  })

  model.setOnLanguageSelected((languageIndex) => {
    if (this.languageSelect) this.languageSelect.selectedIndex = languageIndex
  })

  model.setOnClose(() => this.close())

  model.setOnReload(() => window.location.reload())
  // end region
}
