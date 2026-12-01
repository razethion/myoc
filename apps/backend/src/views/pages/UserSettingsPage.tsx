import type {PasskeySummary, SessionSummary} from '../../lib/auth/passkeys'
import type {CurrentUser} from '../../lib/auth/session'
import {fallbackAvatarDataUrl} from '../../lib/media/avatar'
import {profilePhotoUrl} from '../../lib/media/url'
import {createSettingsSocialLinks, FIXED_SOCIAL_LINKS, type FixedSocialPlatform, type UserSocialLink} from '../../lib/socialLinks'
import {Navbar} from '../components/Navbar'
import {UploadCenter} from '../components/UploadCenter'
import {BaseLayout} from '../layouts/BaseLayout'
import {PROFILE_CROPPER_BROWSER_HELPERS} from '../profileCropperScript'

type UserSettingsPageProps = {
    currentUser: CurrentUser
    passkeys?: PasskeySummary[]
    sessions?: SessionSummary[]
    socialLinks?: UserSocialLink[]
    mediaBaseUrl: string
}

function avatarUrlFor(user: CurrentUser, mediaBaseUrl: string): string {
    if (user.profilePhotoKey) {
        return profilePhotoUrl(mediaBaseUrl, user.id, user.profilePhotoKey)
    }

    return fallbackAvatarDataUrl(user.username)
}

function formatSecurityDate(value: string | null): string {
    if (!value) {
        return 'Never'
    }

    const date = new Date(`${value.replace(' ', 'T')}Z`)

    if (Number.isNaN(date.getTime())) {
        return value
    }

    return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    })
}

function formatPasskeyTransports(transports: string[]): string {
    if (transports.length === 0) {
        return 'Passkey'
    }

    return transports
        .map((transport) => {
            if (transport === 'internal') {
                return 'This device'
            }

            if (transport === 'hybrid') {
                return 'Phone or tablet'
            }

            if (transport === 'usb') {
                return 'USB key'
            }

            if (transport === 'nfc') {
                return 'NFC key'
            }

            return transport
        })
        .join(', ')
}

function SocialIcon({platform}: {platform: FixedSocialPlatform | 'custom'}) {
    if (platform === 'twitter') {
        return (
            <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="currentColor" viewBox="0 0 24 24">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817-5.963 6.817H1.685l7.73-8.835L1.254 2.25h6.826l4.713 6.231 5.451-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
            </svg>
        )
    }

    if (platform === 'telegram') {
        return (
            <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="currentColor" viewBox="0 0 24 24">
                <path d="M9.04 15.47 8.7 20.2c.49 0 .7-.21.96-.46l2.3-2.2 4.77 3.49c.87.48 1.49.23 1.72-.8L21.58 5.6c.31-1.45-.52-2.02-1.37-1.7L1.8 11.02c-1.41.55-1.39 1.33-.24 1.68l4.71 1.47L17.2 7.33c.52-.34.99-.15.6.2l-8.76 7.94Z" />
            </svg>
        )
    }

    if (platform === 'discord') {
        return (
            <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="currentColor" viewBox="0 0 24 24">
                <path d="M20.32 4.37A19.8 19.8 0 0 0 15.36 2.8a13.8 13.8 0 0 0-.63 1.3 18.4 18.4 0 0 0-5.48 0 13.8 13.8 0 0 0-.64-1.3 19.7 19.7 0 0 0-4.96 1.57C.52 9.03-.33 13.58.1 18.07a19.9 19.9 0 0 0 6.08 3.08c.49-.66.92-1.36 1.3-2.1a12.9 12.9 0 0 1-2.05-.98l.5-.39a14.2 14.2 0 0 0 12.15 0l.5.39c-.65.39-1.34.72-2.06.98.38.74.82 1.44 1.3 2.1a19.8 19.8 0 0 0 6.08-3.08c.5-5.2-.85-9.7-3.58-13.7ZM8.02 15.31c-1.18 0-2.16-1.08-2.16-2.41s.95-2.42 2.16-2.42c1.2 0 2.18 1.1 2.16 2.42 0 1.33-.96 2.41-2.16 2.41Zm7.96 0c-1.18 0-2.16-1.08-2.16-2.41s.95-2.42 2.16-2.42c1.2 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.41-2.16 2.41Z" />
            </svg>
        )
    }

    if (platform === 'instagram') {
        return (
            <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="currentColor" viewBox="0 0 24 24">
                <defs>
                    <mask id="instagram-settings-icon">
                        <rect fill="white" height="24" width="24" />
                        <circle cx="12" cy="12" fill="black" r="4" />
                        <circle cx="17.5" cy="6.5" fill="black" r="1.4" />
                    </mask>
                </defs>
                <rect height="20" mask="url(#instagram-settings-icon)" rx="5" width="20" x="2" y="2" />
            </svg>
        )
    }

    if (platform === 'furaffinity') {
        return (
            <svg aria-hidden="true" class="h-6 w-6 opacity-70" fill="currentColor" viewBox="0 0 32 32">
                <path d="M22.427 6.844l-0.344 2.656 3.245 0.958 0.042 2.865 2.974 0.057-0.073 3.005 2.891-0.188c0.005-1.010 0.068-6.724 0.839-9.354zM15.141 24.318c0.073-0.281 0-1.203 0-1.526l-0.063-1.948c-2.698-0.115-5.604 0.427-5.604 2.911 0 0.542 0.229 1.026 0.568 1.401h4.417c0.333-0.188 0.578-0.448 0.682-0.839zM27.188 17.422l0.068-2.995-2.938-0.057-0.047-3.229-3.37-1.151 0.453-3.146h-12.573c-5.094 0-8.781 4.339-8.781 9.089v9.224h5.49c-0.036-0.333-0.047-0.672-0.031-1.005 0.198-4.891 5.599-5.729 9.656-5.609v-1.406c-0.068-1.135-0.99-2.141-3.656-2.141-1.776 0-3.885 0.229-5.25 0.724l0.359-3.182c1.307-0.365 2.776-0.724 5.938-0.724 6.099 0 6.771 2.703 6.724 5.844l-0.031 7.5h3.307v-0.005l0.125 0.005c4.406 0 8.031-3.589 8.484-7.891z" />
            </svg>
        )
    }

    if (platform === 'bluesky') {
        return (
            <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="currentColor" viewBox="0 0 600 530">
                <path d="M135.72 44.03C202.22 93.89 273.63 194.94 300 249.16c26.37-54.22 97.78-155.27 164.28-205.13C512.28 8.05 590-19.79 590 68.8c0 17.7-10.15 148.72-16.11 169.98-20.7 73.96-96.14 92.85-163.25 81.43 117.3 19.95 147.14 86.09 82.68 152.23-122.39 125.59-175.91-31.51-189.63-71.77-2.52-7.39-3.69-10.83-3.69-7.89 0-2.94-1.17.5-3.69 7.89-13.72 40.26-67.24 197.36-189.63 71.77-64.46-66.14-34.62-132.28 82.68-152.23-67.11 11.42-142.55-7.47-163.25-81.43C20.15 217.52 10 86.5 10 68.8 10-19.79 87.72 8.05 135.72 44.03Z" />
            </svg>
        )
    }

    return (
        <svg aria-hidden="true" class="h-5 w-5 opacity-70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
                d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.43"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
            />
            <path
                d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.33-1.33"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
            />
        </svg>
    )
}

function UserSettingsPageScript({userId}: {userId: string}) {
    const script = `
        if (window.location.hostname === '127.0.0.1' || window.location.hostname === '::1') {
            const localhostUrl = new URL(window.location.href);
            localhostUrl.hostname = 'localhost';
            window.location.replace(localhostUrl.toString());
        }

        const settingsForm = document.querySelector('[data-settings-form]');
        const settingsTabButtons = document.querySelectorAll('[data-settings-tab]');
        const settingsPanels = document.querySelectorAll('[data-settings-panel]');

        function activateSettingsTab(name) {
            let matched = false;
            for (const panel of settingsPanels) {
                const active = panel.getAttribute('data-settings-panel') === name;
                panel.hidden = !active;
                if (active) matched = true;
            }
            if (!matched) return activateSettingsTab('profile');
            for (const tab of settingsTabButtons) {
                const active = tab.getAttribute('data-settings-tab') === name;
                tab.classList.toggle('menu-active', active);
                tab.setAttribute('aria-selected', active ? 'true' : 'false');
            }
            window.history.replaceState(null, '', '#' + name);
        }

        for (const tab of settingsTabButtons) {
            tab.addEventListener('click', () => activateSettingsTab(tab.getAttribute('data-settings-tab')));
        }

        const settingsTablist = document.querySelector('[data-settings-tablist]');
        if (settingsTablist) {
            settingsTablist.addEventListener('keydown', (event) => {
                const tabs = Array.from(settingsTabButtons);
                const current = tabs.indexOf(document.activeElement);
                if (current === -1) return;
                let next = null;
                if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = tabs[(current + 1) % tabs.length];
                else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = tabs[(current - 1 + tabs.length) % tabs.length];
                else if (event.key === 'Home') next = tabs[0];
                else if (event.key === 'End') next = tabs[tabs.length - 1];
                if (!next) return;
                event.preventDefault();
                activateSettingsTab(next.getAttribute('data-settings-tab'));
                next.focus();
            });
        }
        activateSettingsTab(window.location.hash.slice(1) || 'profile');

        const settingsAlert = document.querySelector('[data-settings-alert]');
        const settingsAlertMessage = document.querySelector('[data-settings-alert-message]');
        const profilePhotoUploader = document.querySelector('[data-profile-photo-uploader]');
        const profilePhotoInput = document.querySelector('[data-profile-photo-input]');
        const profilePhotoButton = document.querySelector('[data-profile-photo-button]');
        const profilePhotoCropper = document.querySelector('[data-profile-photo-cropper]');
        const profilePhotoCropImage = document.querySelector('[data-profile-photo-crop-image]');
        const profilePhotoImages = document.querySelectorAll('[data-profile-photo-image]');
        const securitySection = document.querySelector('[data-security-section]');
        const passwordFieldset = document.querySelector('[data-password-fieldset]');
        const passwordInput = document.querySelector('[data-password-input]');
        const passkeyList = document.querySelector('[data-passkey-list]');
        const passkeyCountText = document.querySelector('[data-passkey-count-text]');
        const noPasskeysMessage = document.querySelector('[data-no-passkeys-message]');
        const addPasskeyButton = document.querySelector('[data-add-passkey-button]');
        const passkeySetupModal = document.querySelector('[data-passkey-setup-modal]');
        const passkeySetupStepPanels = document.querySelectorAll('[data-passkey-setup-step]');
        const passkeySetupCreateButton = document.querySelector('[data-passkey-setup-create-button]');
        const passkeySetupPhraseText = document.querySelector('[data-passkey-setup-phrase]');
        const passkeySetupSavedButton = document.querySelector('[data-passkey-setup-saved-button]');
        const passkeySetupConfirmInput = document.querySelector('[data-passkey-setup-confirm-input]');
        const passkeySetupConfirmButton = document.querySelector('[data-passkey-setup-confirm-button]');
        const passkeySetupDoneButton = document.querySelector('[data-passkey-setup-done-button]');
        const passkeyNameInput = document.querySelector('[data-passkey-name]');
        const regenerateRecoveryButton = document.querySelector('[data-regenerate-recovery-button]');
        const completeSecureAccountButton = document.querySelector('[data-complete-secure-account-button]');
        const revokeOtherSessionsButton = document.querySelector('[data-revoke-other-sessions-button]');
        const recoveryModal = document.querySelector('[data-recovery-modal]');
        const recoveryPhraseText = document.querySelector('[data-recovery-phrase]');
        const recoverySavedButton = document.querySelector('[data-recovery-saved-button]');
        const recoveryConfirmPanel = document.querySelector('[data-recovery-confirm-panel]');
        const recoveryConfirmInput = document.querySelector('[data-recovery-confirm-input]');
        const recoveryConfirmButton = document.querySelector('[data-recovery-confirm-button]');
        const lastPasskeyRemovedModal = document.querySelector('[data-last-passkey-removed-modal]');
        const lastPasskeyCreateButton = document.querySelector('[data-last-passkey-create-button]');
        const lastPasskeyPasswordButton = document.querySelector('[data-last-passkey-password-button]');
        let profilePhotoCropperInstance = null;
        let profilePhotoObjectUrl = null;
        let passkeySetupCompleted = false;
        let pendingLastPasskeyRemoval = null;
        ${PROFILE_CROPPER_BROWSER_HELPERS}

        function showSettingsAlert(message, isSuccess = false) {
            settingsAlertMessage.textContent = message;
            settingsAlert.classList.toggle('alert-error', !isSuccess);
            settingsAlert.classList.toggle('alert-success', isSuccess);
            settingsAlert.classList.remove('invisible');
            settingsAlert.scrollIntoView({ block: 'nearest' });
        }

        function clearSettingsAlert() {
            settingsAlert.classList.add('invisible');
            settingsAlertMessage.textContent = '';
            settingsAlert.classList.remove('alert-error', 'alert-success');
        }

        function csrfToken() {
            return securitySection?.dataset.csrfToken || settingsForm?.querySelector('input[name="csrfToken"]')?.value || '';
        }

        async function postSecurityJson(url, body = {}) {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    accept: 'application/json',
                    'content-type': 'application/json',
                    'x-csrf-token': csrfToken(),
                },
                body: JSON.stringify(body),
            });
            const responseBody = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(responseBody.error || 'Security settings could not be updated.');
            }

            return responseBody;
        }

        async function deleteSecurityJson(url) {
            const response = await fetch(url, {
                method: 'DELETE',
                headers: {
                    accept: 'application/json',
                    'x-csrf-token': csrfToken(),
                },
            });
            const responseBody = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(responseBody.error || 'Security settings could not be updated.');
            }

            return responseBody;
        }

        function setButtonWorking(button, isWorking, label) {
            if (!button) {
                return () => {};
            }

            const originalLabel = button.textContent;
            button.disabled = isWorking;

            if (label) {
                button.textContent = label;
            }

            return () => {
                button.disabled = false;
                button.textContent = originalLabel;
            };
        }

        function openRecoveryModal(phrase) {
            if (!recoveryModal || !recoveryPhraseText) {
                return;
            }

            recoveryPhraseText.textContent = phrase;

            if (recoveryConfirmPanel) {
                recoveryConfirmPanel.hidden = true;
            }

            if (recoveryConfirmInput) {
                recoveryConfirmInput.value = '';
            }

            recoveryModal.showModal();
        }

        function setPasskeySetupStep(step) {
            for (const panel of passkeySetupStepPanels) {
                panel.hidden = panel.dataset.passkeySetupStep !== step;
            }
        }

        function openPasskeySetupModal() {
            if (!passkeySetupModal) {
                return;
            }

            if (passkeyNameInput) {
                passkeyNameInput.value = '';
            }

            if (passkeySetupConfirmInput) {
                passkeySetupConfirmInput.value = '';
            }

            if (passkeySetupPhraseText) {
                passkeySetupPhraseText.textContent = '';
            }

            setPasskeySetupStep('passkey');
            passkeySetupModal.showModal();
            passkeyNameInput?.focus();
        }

        function passkeyCount() {
            return Number.parseInt(securitySection?.dataset.passkeyCount || '0', 10) || 0;
        }

        function updatePasskeyCount(count) {
            if (securitySection) {
                securitySection.dataset.passkeyCount = String(count);
            }

            if (passkeyCountText) {
                passkeyCountText.textContent = String(count);
            }

            if (passkeyList) {
                passkeyList.hidden = count === 0;
            }

            if (noPasskeysMessage) {
                noPasskeysMessage.hidden = count !== 0;
            }
        }

        function revealPasswordField() {
            if (!passwordFieldset || !passwordInput) {
                return;
            }

            activateSettingsTab('security');
            passwordFieldset.hidden = false;
            passwordInput.focus();
            passwordFieldset.scrollIntoView({ block: 'center' });
        }

        function openLastPasskeyPrompt() {
            if (lastPasskeyRemovedModal) {
                lastPasskeyRemovedModal.showModal();
                return;
            }

            revealPasswordField();
        }

        async function removePendingLastPasskey() {
            if (!pendingLastPasskeyRemoval?.id) {
                return false;
            }

            const pendingRemoval = pendingLastPasskeyRemoval;
            await deleteSecurityJson('/api/security/passkeys/' + encodeURIComponent(pendingRemoval.id));
            pendingRemoval.item?.remove();
            updatePasskeyCount(Math.max(0, passkeyCount() - 1));
            pendingLastPasskeyRemoval = null;
            return true;
        }

        function clearCustomValidity(form) {
            for (const input of form.querySelectorAll('input, textarea')) {
                input.setCustomValidity('');
            }
        }

        function validateUrl(input, label) {
            const value = input.value.trim();
            input.value = value;
            input.setCustomValidity('');

            if (!value) {
                return true;
            }

            try {
                const url = new URL(value);

                if (url.protocol !== 'https:') {
                    input.setCustomValidity(label + ' must start with https://');
                    return false;
                }
            } catch {
                input.setCustomValidity(label + ' must be a valid URL');
                return false;
            }

            return true;
        }

        function prepareOptionalSocialInputs(form) {
            for (const input of form.querySelectorAll('[data-social-url]')) {
                input.required = false;
                input.removeAttribute('required');

                if (!input.value.trim()) {
                    input.value = '';
                    input.setCustomValidity('');
                }
            }
        }

        function clearSocialValidityForInput(input) {
            if (!input) {
                return;
            }

            input.setCustomValidity('');

            if (input.matches('[data-social-url]') && !input.value.trim()) {
                input.required = false;
                input.removeAttribute('required');
            }

            if (input.name === 'customLinkLabel' || input.name === 'customLinkUrl') {
                const form = input.form;
                const customLabel = form && form.elements.namedItem('customLinkLabel');
                const customUrl = form && form.elements.namedItem('customLinkUrl');

                if (customLabel) customLabel.setCustomValidity('');
                if (customUrl) customUrl.setCustomValidity('');
            }
        }

        function validateSettingsForm(form) {
            clearCustomValidity(form);
            prepareOptionalSocialInputs(form);

            for (const input of form.querySelectorAll('[data-social-url]')) {
                validateUrl(input, input.dataset.socialLabel || 'Social link');
            }

            const customLabel = form.elements.namedItem('customLinkLabel');
            const customUrl = form.elements.namedItem('customLinkUrl');

            customLabel.value = customLabel.value.trim();
            customUrl.value = customUrl.value.trim();

            const hasCustomLabel = customLabel.value.length > 0;
            const hasCustomUrl = customUrl.value.length > 0;

            if (hasCustomLabel && !hasCustomUrl) {
                customUrl.setCustomValidity('Custom link requires a URL');
            }

            if (hasCustomUrl && !hasCustomLabel) {
                customLabel.setCustomValidity('Custom link requires a label');
            }

            if (hasCustomUrl) {
                validateUrl(customUrl, 'Custom link');
            }

            const revealInvalidPanel = () => {
                const invalidControl = form.querySelector(':invalid');
                const invalidPanel = invalidControl?.closest('[data-settings-panel]');
                if (invalidPanel) {
                    activateSettingsTab(invalidPanel.getAttribute('data-settings-panel'));
                }
            };
            revealInvalidPanel();
            if (!form.reportValidity()) {
                revealInvalidPanel();
                showSettingsAlert('Check the highlighted fields and try again.');
                return false;
            }

            return true;
        }

        function canvasToBlob(canvas) {
            return new Promise((resolve, reject) => {
                canvas.toBlob((blob) => {
                    if (blob) {
                        resolve(blob);
                    } else {
                        reject(new Error('Could not prepare profile photo.'));
                    }
                }, 'image/png');
            });
        }

        function resetProfilePhotoCropper() {
            if (profilePhotoCropperInstance) {
                profilePhotoCropperInstance.destroy();
                profilePhotoCropperInstance = null;
            }

            if (profilePhotoObjectUrl) {
                URL.revokeObjectURL(profilePhotoObjectUrl);
                profilePhotoObjectUrl = null;
            }

            if (profilePhotoCropImage) {
                profilePhotoCropImage.removeAttribute('src');
            }

            if (profilePhotoCropper) {
                profilePhotoCropper.classList.add('hidden');
            }

            if (profilePhotoButton) {
                profilePhotoButton.disabled = true;
            }
        }

        async function loadProfilePhotoForCropping(file) {
            if (!file.type.startsWith('image/')) {
                throw new Error('Choose an image file.');
            }

            if (typeof Cropper === 'undefined') {
                throw new Error('Profile photo editor could not load. Refresh and try again.');
            }

            if (profilePhotoCropperInstance) {
                profilePhotoCropperInstance.destroy();
                profilePhotoCropperInstance = null;
            }

            if (profilePhotoObjectUrl) {
                URL.revokeObjectURL(profilePhotoObjectUrl);
            }

            profilePhotoObjectUrl = URL.createObjectURL(file);
            profilePhotoCropImage.src = profilePhotoObjectUrl;
            profilePhotoCropper.classList.remove('hidden');
            profilePhotoCropperInstance = createProfileCropper(profilePhotoCropImage);
            await initializeProfileCropper(profilePhotoCropperInstance);
        }

        async function createCroppedProfilePhoto() {
            if (!profilePhotoCropperInstance) {
                throw new Error('Choose a profile photo first.');
            }

            const canvas = await createProfileCropCanvas(profilePhotoCropperInstance);

            return await canvasToBlob(canvas);
        }

        if (profilePhotoInput && profilePhotoButton && profilePhotoCropper && profilePhotoCropImage) {
            profilePhotoInput.addEventListener('change', async () => {
                clearSettingsAlert();
                resetProfilePhotoCropper();

                const file = profilePhotoInput.files && profilePhotoInput.files[0];

                if (!file) {
                    return;
                }

                try {
                    await loadProfilePhotoForCropping(file);
                    profilePhotoButton.disabled = false;
                } catch (error) {
                    resetProfilePhotoCropper();
                    showSettingsAlert(error instanceof Error ? error.message : 'Could not prepare profile photo.');
                }
            });

            profilePhotoButton.addEventListener('click', async () => {
                if (!profilePhotoUploader || !profilePhotoCropperInstance) {
                    showSettingsAlert('Choose a profile photo first.');
                    return;
                }

                clearSettingsAlert();
                const originalLabel = profilePhotoButton.textContent;
                profilePhotoButton.disabled = true;
                profilePhotoButton.textContent = 'Uploading...';

                let croppedProfilePhotoBlob;

                try {
                    croppedProfilePhotoBlob = await createCroppedProfilePhoto();
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Could not prepare profile photo.');
                    profilePhotoButton.disabled = false;
                    profilePhotoButton.textContent = originalLabel;
                    return;
                }

                const formData = new FormData();
                formData.set('csrfToken', profilePhotoUploader.dataset.csrfToken || '');
                formData.set('profilePhoto', new File([croppedProfilePhotoBlob], 'profile-photo.png', {
                    type: 'image/png',
                }));

                try {
                    const csrfToken = profilePhotoUploader.dataset.csrfToken || '';
                    const uploadForm = new FormData();
                    uploadForm.set('kind', 'user-profile');
                    uploadForm.set('targetId', ${JSON.stringify(userId)});
                    uploadForm.set('source', formData.get('profilePhoto'));
                    const response = await fetch('/api/image-uploads', {
                        method: 'POST',
                        headers: {
                            accept: 'application/json',
                            'idempotency-key': crypto.randomUUID(),
                            'x-csrf-token': csrfToken,
                        },
                        body: uploadForm,
                    });

                    const body = await response.json().catch(() => ({}));

                    if (!response.ok) {
                        showSettingsAlert(body.error || 'Profile photo could not be uploaded.');
                        return;
                    }

                    showSettingsAlert('Profile photo is processing.', true);
                    window.myocUploadCenter?.track(body, {
                        label: 'Profile photo',
                        csrfToken,
                        onReady(result) {
                            if (!result.url) return;
                            const profilePhotoUrl = result.url + '?v=' + Date.now();
                            for (const image of profilePhotoImages) image.src = profilePhotoUrl;
                            showSettingsAlert('Profile photo updated.', true);
                        },
                        onFailed(error) {
                            showSettingsAlert(error.message || 'Profile photo could not be processed.');
                        }
                    });

                    profilePhotoInput.value = '';
                    resetProfilePhotoCropper();
                } catch {
                    showSettingsAlert('Could not reach the server. Try again.');
                } finally {
                    profilePhotoButton.disabled = !profilePhotoCropperInstance;
                    profilePhotoButton.textContent = originalLabel;
                }
            });
        }

        if (addPasskeyButton) {
            addPasskeyButton.addEventListener('click', () => {
                clearSettingsAlert();
                openPasskeySetupModal();
            });
        }

        if (passkeySetupModal && securitySection?.dataset.forcePasskeySetup === 'true') {
            passkeySetupModal.addEventListener('close', () => {
                if (!passkeySetupCompleted) {
                    requestAnimationFrame(() => openPasskeySetupModal());
                }
            });

            requestAnimationFrame(() => openPasskeySetupModal());
        }

        if (passkeySetupCreateButton) {
            passkeySetupCreateButton.addEventListener('click', async () => {
                clearSettingsAlert();

                if (!window.SimpleWebAuthnBrowser?.startRegistration) {
                    showSettingsAlert('Passkeys could not load. Refresh and try again.');
                    return;
                }

                const resetButton = setButtonWorking(passkeySetupCreateButton, true, 'Creating...');

                try {
                    const optionsBody = await postSecurityJson('/api/security/passkeys/options');
                    const credential = await window.SimpleWebAuthnBrowser.startRegistration({
                        optionsJSON: optionsBody.options,
                    });
                    await postSecurityJson('/api/security/passkeys/verify', {
                        challengeId: optionsBody.challengeId,
                        credential,
                        name: passkeyNameInput?.value || '',
                    });
                    const recoveryBody = await postSecurityJson('/api/security/recovery/regenerate');
                    passkeySetupPhraseText.textContent = recoveryBody.recoveryPhrase;
                    setPasskeySetupStep('recovery');
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Passkey could not be added.');
                } finally {
                    resetButton();
                }
            });
        }

        if (passkeySetupSavedButton) {
            passkeySetupSavedButton.addEventListener('click', () => {
                setPasskeySetupStep('confirm');
                passkeySetupConfirmInput?.focus();
            });
        }

        if (passkeySetupConfirmButton) {
            passkeySetupConfirmButton.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(passkeySetupConfirmButton, true, 'Securing...');

                try {
                    await postSecurityJson('/api/security/recovery/confirm', {
                        recoveryPhrase: passkeySetupConfirmInput?.value || '',
                    });
                    await postSecurityJson('/api/security/complete');
                    setPasskeySetupStep('done');
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Account could not be secured.');
                } finally {
                    resetButton();
                }
            });
        }

        if (passkeySetupDoneButton) {
            passkeySetupDoneButton.addEventListener('click', () => {
                passkeySetupCompleted = true;
                window.location.reload();
            });
        }

        if (lastPasskeyCreateButton) {
            lastPasskeyCreateButton.addEventListener('click', () => {
                lastPasskeyRemovedModal?.close();
                openPasskeySetupModal();
            });
        }

        if (lastPasskeyPasswordButton) {
            lastPasskeyPasswordButton.addEventListener('click', () => {
                lastPasskeyRemovedModal?.close();
                revealPasswordField();
                showSettingsAlert(pendingLastPasskeyRemoval
                    ? 'Enter a password, then save changes to remove this passkey.'
                    : 'Enter a password, then save changes.', true);
            });
        }

        for (const button of document.querySelectorAll('[data-remove-passkey-button]')) {
            button.addEventListener('click', async () => {
                clearSettingsAlert();

                if (!window.confirm('Remove this passkey?')) {
                    return;
                }

                const resetButton = setButtonWorking(button, true, 'Removing...');

                try {
                    const wasLastPasskey = passkeyCount() <= 1;
                    const passkeyItem = button.closest('[data-passkey-item]');

                    await deleteSecurityJson('/api/security/passkeys/' + encodeURIComponent(button.dataset.passkeyId || ''));
                    passkeyItem?.remove();
                    updatePasskeyCount(Math.max(0, passkeyCount() - 1));
                    showSettingsAlert('Passkey removed.', true);

                    if (wasLastPasskey) {
                        openLastPasskeyPrompt();
                        return;
                    }

                    window.location.reload();
                } catch (error) {
                    const message = error instanceof Error ? error.message : 'Passkey could not be removed.';

                    if (message === 'Add another passkey before removing this one') {
                        pendingLastPasskeyRemoval = {
                            id: button.dataset.passkeyId || '',
                            item: button.closest('[data-passkey-item]'),
                        };
                        showSettingsAlert('Set a password, save changes, and this passkey will be removed.', true);
                        openLastPasskeyPrompt();
                    } else {
                        showSettingsAlert(message);
                    }
                } finally {
                    resetButton();
                }
            });
        }

        if (regenerateRecoveryButton) {
            regenerateRecoveryButton.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(regenerateRecoveryButton, true, 'Generating...');

                try {
                    const body = await postSecurityJson('/api/security/recovery/regenerate');
                    openRecoveryModal(body.recoveryPhrase);
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Recovery phrase could not be generated.');
                } finally {
                    resetButton();
                }
            });
        }

        if (recoverySavedButton) {
            recoverySavedButton.addEventListener('click', () => {
                if (recoveryConfirmPanel) {
                    recoveryConfirmPanel.hidden = false;
                }

                recoveryConfirmInput?.focus();
            });
        }

        if (recoveryConfirmButton) {
            recoveryConfirmButton.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(recoveryConfirmButton, true, 'Confirming...');

                try {
                    await postSecurityJson('/api/security/recovery/confirm', {
                        recoveryPhrase: recoveryConfirmInput?.value || '',
                    });
                    recoveryModal?.close();
                    showSettingsAlert('Recovery phrase confirmed.', true);
                    window.location.reload();
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Recovery phrase could not be confirmed.');
                } finally {
                    resetButton();
                }
            });
        }

        if (completeSecureAccountButton) {
            completeSecureAccountButton.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(completeSecureAccountButton, true, 'Completing...');

                try {
                    await postSecurityJson('/api/security/complete');
                    showSettingsAlert('Account security updated.', true);
                    window.location.reload();
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Account security could not be completed.');
                } finally {
                    resetButton();
                }
            });
        }

        if (revokeOtherSessionsButton) {
            revokeOtherSessionsButton.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(revokeOtherSessionsButton, true, 'Revoking...');

                try {
                    await postSecurityJson('/api/security/sessions/revoke-others');
                    showSettingsAlert('Other sessions revoked.', true);
                    window.location.reload();
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Sessions could not be revoked.');
                } finally {
                    resetButton();
                }
            });
        }

        for (const button of document.querySelectorAll('[data-revoke-session-button]')) {
            button.addEventListener('click', async () => {
                clearSettingsAlert();
                const resetButton = setButtonWorking(button, true, 'Revoking...');

                try {
                    await postSecurityJson('/api/security/sessions/' + encodeURIComponent(button.dataset.sessionId || '') + '/revoke');
                    showSettingsAlert('Session revoked.', true);
                    window.location.reload();
                } catch (error) {
                    showSettingsAlert(error instanceof Error ? error.message : 'Session could not be revoked.');
                } finally {
                    resetButton();
                }
            });
        }

        if (settingsForm) {
            prepareOptionalSocialInputs(settingsForm);

            settingsForm.addEventListener('input', (event) => {
                clearSettingsAlert();
                clearSocialValidityForInput(event.target);
            });

            settingsForm.addEventListener('change', (event) => {
                clearSocialValidityForInput(event.target);
            });

            settingsForm.addEventListener('submit', async (event) => {
                event.preventDefault();
                if (!validateSettingsForm(settingsForm)) {
                    return;
                }

                if (pendingLastPasskeyRemoval && !passwordInput?.value.trim()) {
                    revealPasswordField();
                    showSettingsAlert('Enter a password before removing your last passkey.');
                    return;
                }

                clearSettingsAlert();

                const submitButton = settingsForm.querySelector('button[type="submit"]');
                const originalLabel = submitButton.textContent;
                submitButton.disabled = true;
                submitButton.textContent = 'Saving...';

                try {
                    const response = await fetch(settingsForm.action, {
                        method: 'POST',
                        headers: {
                            accept: 'application/json',
                        },
                        body: new FormData(settingsForm),
                    });

                    if (!response.ok) {
                        const body = await response.json().catch(() => ({}));
                        showSettingsAlert(body.error || 'Settings could not be saved.');
                        return;
                    }

                    if (pendingLastPasskeyRemoval) {
                        try {
                            const removedPasskey = await removePendingLastPasskey();

                            if (removedPasskey) {
                                showSettingsAlert('Password saved and passkey removed.', true);
                                window.location.reload();
                                return;
                            }
                        } catch (error) {
                            const message = error instanceof Error ? error.message : 'Passkey could not be removed.';
                            showSettingsAlert('Password saved, but passkey could not be removed: ' + message);
                            return;
                        }
                    }

                    showSettingsAlert('Settings saved.', true);
                } catch {
                    showSettingsAlert('Could not reach the server. Try again.');
                } finally {
                    submitButton.disabled = false;
                    submitButton.textContent = originalLabel;
                }
            });
        }
    `

    return <script dangerouslySetInnerHTML={{__html: script}}></script>
}

export function UserSettingsPage({currentUser, passkeys = [], sessions = [], socialLinks = [], mediaBaseUrl}: UserSettingsPageProps) {
    const socialValues = createSettingsSocialLinks(socialLinks)
    const hasPasskeys = passkeys.length > 0
    const recoveryPhraseConfirmed = currentUser.recoveryPhraseConfirmed === true
    const secureAccountRequired = currentUser.secureAccountRequired === true

    return (
        <BaseLayout
            mediaBaseUrl={mediaBaseUrl}
            head={<style>{`[data-profile-photo-cropper] cropper-canvas { height: min(22rem, 55vh); }`}</style>}
            title="User Settings | MyOC"
        >
            <UploadCenter />
            <Navbar currentUser={currentUser} mediaBaseUrl={mediaBaseUrl} />

            <main class="container mx-auto max-w-5xl px-3 py-6 sm:px-0">
                <div class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div class="min-w-0">
                        <h1 class="text-4xl font-bold sm:text-5xl">User Settings</h1>
                    </div>
                </div>

                <div class="flex flex-col gap-10 md:flex-row">
                    {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: nav with role="tablist" is the ARIA tabs pattern; the daisyUI menu list stays presentational. */}
                    <nav aria-label="Settings sections" class="md:w-52 md:shrink-0" role="tablist">
                        <ul class="menu rounded-box border border-base-300 bg-base-200 gap-1 p-2" data-settings-tablist role="presentation">
                            <li role="presentation">
                                <button
                                    aria-controls="settings-panel-profile settings-panel-profile-social"
                                    aria-selected="false"
                                    class="justify-start"
                                    data-settings-tab="profile"
                                    id="settings-tab-profile"
                                    role="tab"
                                    type="button"
                                >
                                    <svg
                                        aria-hidden="true"
                                        class="h-5 w-5 shrink-0 opacity-70"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.5"
                                        viewBox="0 0 24 24"
                                        xmlns="http://www.w3.org/2000/svg"
                                    >
                                        <path
                                            d="M17.982 18.725A7.488 7.488 0 0 0 12 15.75a7.488 7.488 0 0 0-5.982 2.975m11.963 0a9 9 0 1 0-11.963 0m11.963 0A8.966 8.966 0 0 1 12 21a8.966 8.966 0 0 1-5.982-2.275M15 9.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                        ></path>
                                    </svg>
                                    Profile
                                </button>
                            </li>
                            <li role="presentation">
                                <button
                                    aria-controls="settings-panel-security"
                                    aria-selected="false"
                                    class="justify-start"
                                    data-settings-tab="security"
                                    id="settings-tab-security"
                                    role="tab"
                                    type="button"
                                >
                                    <svg
                                        aria-hidden="true"
                                        class="h-5 w-5 shrink-0 opacity-70"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.5"
                                        viewBox="0 0 24 24"
                                        xmlns="http://www.w3.org/2000/svg"
                                    >
                                        <path
                                            d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                        ></path>
                                    </svg>
                                    Security
                                </button>
                            </li>
                            <li role="presentation">
                                <button
                                    aria-controls="settings-panel-preferences"
                                    aria-selected="false"
                                    class="justify-start"
                                    data-settings-tab="preferences"
                                    id="settings-tab-preferences"
                                    role="tab"
                                    type="button"
                                >
                                    <svg
                                        aria-hidden="true"
                                        class="h-5 w-5 shrink-0 opacity-70"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.5"
                                        viewBox="0 0 24 24"
                                        xmlns="http://www.w3.org/2000/svg"
                                    >
                                        <path
                                            d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                        ></path>
                                    </svg>
                                    Preferences
                                </button>
                            </li>
                            <li role="presentation">
                                <button
                                    aria-controls="settings-panel-migration"
                                    aria-selected="false"
                                    class="justify-start"
                                    data-settings-tab="migration"
                                    id="settings-tab-migration"
                                    role="tab"
                                    type="button"
                                >
                                    <svg
                                        aria-hidden="true"
                                        class="h-5 w-5 shrink-0 opacity-70"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.5"
                                        viewBox="0 0 24 24"
                                        xmlns="http://www.w3.org/2000/svg"
                                    >
                                        <path
                                            d="M6.429 9.75 2.25 12l4.179 2.25m0-4.5 5.571 3 5.571-3m-11.142 0L2.25 7.5 12 2.25l9.75 5.25-4.179 2.25m0 0L21.75 12l-4.179 2.25m0 0 4.179 2.25L12 21.75 2.25 16.5l4.179-2.25m11.142 0-5.571 3-5.571-3"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                        ></path>
                                    </svg>
                                    Toyhou.se Migration
                                </button>
                            </li>
                        </ul>
                    </nav>

                    <div class="min-w-0 flex-1">
                        <form action="/settings" class="space-y-8" data-settings-form method="post" novalidate>
                            <input name="csrfToken" type="hidden" value={currentUser.csrfToken} />

                            <section
                                aria-labelledby="settings-tab-security"
                                class="space-y-5"
                                data-csrf-token={currentUser.csrfToken}
                                data-force-passkey-setup={secureAccountRequired ? 'true' : 'false'}
                                data-passkey-count={passkeys.length}
                                data-security-section
                                data-settings-panel="security"
                                hidden
                                id="settings-panel-security"
                                role="tabpanel"
                            >
                                <div>
                                    <h2 class="text-2xl font-bold">Account Login</h2>
                                </div>

                                <div class={hasPasskeys ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-2'}>
                                    <fieldset class="fieldset">
                                        <label class="fieldset-label" for="email">
                                            Email
                                        </label>
                                        <input
                                            autocomplete="email"
                                            class="input input-bordered w-full"
                                            id="email"
                                            name="email"
                                            required
                                            type="email"
                                            value={currentUser.email}
                                        />
                                    </fieldset>

                                    <fieldset class="fieldset" data-password-fieldset hidden={hasPasskeys}>
                                        <label class="fieldset-label" for="password">
                                            Password
                                        </label>
                                        <input
                                            autocomplete="new-password"
                                            class="input input-bordered w-full"
                                            data-password-input
                                            id="password"
                                            minLength={8}
                                            name="password"
                                            placeholder="Enter a new password"
                                            type="password"
                                        />
                                        <div class="label">
                                            <span class="label-text-alt">Leave blank to keep your current password.</span>
                                        </div>
                                    </fieldset>
                                </div>

                                {secureAccountRequired ? (
                                    <div class="alert alert-warning">
                                        <div>
                                            <p class="font-bold">Secure your account</p>
                                            <p class="text-sm">
                                                Add a fresh passkey, review active sessions, revoke anything unfamiliar, then regenerate and
                                                confirm a recovery phrase.
                                            </p>
                                        </div>
                                    </div>
                                ) : null}

                                {!hasPasskeys ? (
                                    <div class="alert alert-info">
                                        <div>
                                            <p class="font-bold">Create a passkey</p>
                                            <p class="text-sm">Passkeys are the preferred sign-in method for MyOC accounts!</p>
                                        </div>
                                    </div>
                                ) : null}

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 class="text-xl font-bold">Passkey Setup</h3>
                                            <p class="mt-1 text-sm text-base-content/70">
                                                Create a passkey, save a recovery phrase, and remove password sign-in.
                                            </p>
                                        </div>
                                        <button class="btn btn-primary" data-add-passkey-button type="button">
                                            Add Passkey
                                        </button>
                                    </div>
                                </div>

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 class="text-xl font-bold">Passkeys</h3>
                                            <p class="text-sm text-base-content/70">
                                                <span data-passkey-count-text>{passkeys.length}</span> registered
                                            </p>
                                        </div>
                                    </div>

                                    <div class="mt-4 space-y-3" data-passkey-list hidden={!hasPasskeys}>
                                        {passkeys.map((passkey) => (
                                            <div class="rounded-box border border-base-300 bg-base-100 p-3" data-passkey-item>
                                                <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                                    <div class="min-w-0">
                                                        <div class="flex flex-wrap items-center gap-2">
                                                            <p class="font-semibold">{passkey.name}</p>
                                                            {passkey.backedUp ? (
                                                                <span class="badge badge-success badge-sm">Synced</span>
                                                            ) : (
                                                                <span class="badge badge-neutral badge-sm">Single device</span>
                                                            )}
                                                        </div>
                                                        <p class="mt-1 text-sm text-base-content/70">
                                                            {formatPasskeyTransports(passkey.transports)} · Added{' '}
                                                            {formatSecurityDate(passkey.createdAt)} · Last used{' '}
                                                            {formatSecurityDate(passkey.lastUsedAt)}
                                                        </p>
                                                    </div>
                                                    <button
                                                        class="btn btn-ghost btn-sm"
                                                        data-passkey-id={passkey.id}
                                                        data-remove-passkey-button
                                                        type="button"
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    <p class="mt-4 text-sm text-base-content/70" data-no-passkeys-message hidden={hasPasskeys}>
                                        No passkeys registered.
                                    </p>
                                </div>

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 class="text-xl font-bold">Recovery Phrase</h3>
                                            <p class="mt-1 text-sm text-base-content/70">
                                                Status: {recoveryPhraseConfirmed ? 'Confirmed' : 'Needs confirmation'}
                                            </p>
                                        </div>
                                        <button class="btn btn-secondary" data-regenerate-recovery-button type="button">
                                            Regenerate Phrase
                                        </button>
                                    </div>
                                </div>

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 class="text-xl font-bold">Sessions</h3>
                                            <p class="mt-1 text-sm text-base-content/70">{sessions.length} active</p>
                                        </div>
                                        <button class="btn btn-secondary" data-revoke-other-sessions-button type="button">
                                            Revoke Other Sessions
                                        </button>
                                    </div>

                                    {sessions.length > 0 ? (
                                        <div class="mt-4 overflow-x-auto">
                                            <table class="table table-sm">
                                                <thead>
                                                    <tr>
                                                        <th>Session</th>
                                                        <th>Created</th>
                                                        <th>Expires</th>
                                                        <th></th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {sessions.map((session) => (
                                                        <tr>
                                                            <td>{session.isCurrent ? 'Current' : 'Active'}</td>
                                                            <td>{formatSecurityDate(session.createdAt)}</td>
                                                            <td>{formatSecurityDate(session.expiresAt)}</td>
                                                            <td class="text-right">
                                                                {session.isCurrent ? (
                                                                    <span class="badge badge-primary badge-sm">This session</span>
                                                                ) : (
                                                                    <button
                                                                        class="btn btn-ghost btn-xs"
                                                                        data-revoke-session-button
                                                                        data-session-id={session.id}
                                                                        type="button"
                                                                    >
                                                                        Revoke
                                                                    </button>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    ) : null}
                                </div>

                                {secureAccountRequired ? (
                                    <div class="flex justify-end">
                                        <button class="btn btn-primary" data-complete-secure-account-button type="button">
                                            Complete Security Review
                                        </button>
                                    </div>
                                ) : null}
                            </section>

                            <section
                                aria-labelledby="settings-tab-profile"
                                class="space-y-5"
                                data-settings-panel="profile"
                                id="settings-panel-profile"
                                role="tabpanel"
                            >
                                <div>
                                    <h2 class="text-2xl font-bold">Profile</h2>
                                </div>

                                <fieldset class="fieldset">
                                    <label class="fieldset-label" for="username">
                                        Username
                                    </label>
                                    <label class="input input-bordered w-full">
                                        <span class="opacity-60">@</span>
                                        <input
                                            class="grow"
                                            id="username"
                                            maxLength={32}
                                            minLength={3}
                                            name="username"
                                            pattern="[A-Za-z0-9_]+"
                                            required
                                            title="Use 3-32 letters, numbers, or underscores."
                                            type="text"
                                            value={currentUser.username}
                                        />
                                    </label>
                                    <div class="label justify-between">
                                        <span class="label-text-alt">Letters, numbers, and underscores only.</span>
                                        <span class="label-text-alt">32 characters max</span>
                                    </div>
                                </fieldset>

                                <fieldset class="fieldset">
                                    <label class="fieldset-label" for="bio">
                                        Bio
                                    </label>
                                    <textarea
                                        class="textarea textarea-bordered min-h-32 w-full resize-y"
                                        id="bio"
                                        maxLength={255}
                                        name="bio"
                                        placeholder="Write a short profile bio..."
                                    >
                                        {currentUser.bio}
                                    </textarea>
                                    <div class="label justify-end">
                                        <span class="label-text-alt">255 characters max</span>
                                    </div>
                                </fieldset>

                                <section
                                    class="rounded-box border border-base-300 bg-base-200 p-4"
                                    data-csrf-token={currentUser.csrfToken}
                                    data-profile-photo-uploader
                                >
                                    <div class="flex flex-col gap-4 sm:flex-row sm:items-center">
                                        <img
                                            alt={`${currentUser.username} profile preview`}
                                            class="h-24 w-24 shrink-0 rounded object-cover"
                                            data-profile-photo-image
                                            data-profile-photo-preview
                                            src={avatarUrlFor(currentUser, mediaBaseUrl)}
                                        />

                                        <div class="min-w-0 flex-1">
                                            <h3 class="text-xl font-bold">Profile Photo</h3>
                                            <p class="mt-1 text-sm text-base-content/70">
                                                You'll be able to crop the image before uploading.
                                            </p>

                                            <div class="mt-4 flex flex-col gap-3 sm:flex-row">
                                                <input
                                                    accept="image/*"
                                                    class="file-input file-input-bordered w-full"
                                                    data-profile-photo-input
                                                    type="file"
                                                />
                                                <button class="btn btn-secondary" data-profile-photo-button disabled type="button">
                                                    Upload Photo
                                                </button>
                                            </div>

                                            <div
                                                class="mt-4 hidden rounded-box border border-base-300 bg-base-100 p-4"
                                                data-profile-photo-cropper
                                            >
                                                <div class="max-h-[22rem] overflow-hidden rounded-box bg-base-300">
                                                    <img
                                                        alt="Selected avatar crop editor"
                                                        class="block max-h-[22rem] w-full object-contain"
                                                        data-profile-photo-crop-image
                                                    />
                                                </div>
                                                <p class="mt-3 text-xs text-base-content/60">
                                                    Drag the image or crop box to choose the square area.
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                </section>
                            </section>

                            <section
                                aria-labelledby="settings-tab-preferences"
                                class="space-y-5"
                                data-settings-panel="preferences"
                                hidden
                                id="settings-panel-preferences"
                                role="tabpanel"
                            >
                                <div>
                                    <h2 class="text-2xl font-bold">Preferences</h2>
                                </div>

                                <section class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <label class="flex cursor-pointer items-start gap-3">
                                        <input
                                            checked={currentUser.displayNsfwMedia}
                                            class="checkbox checkbox-primary mt-1"
                                            name="displayNsfwMedia"
                                            type="checkbox"
                                            value="true"
                                        />
                                        <span>
                                            <span class="block font-bold">Display NSFW media</span>
                                            <span class="mt-1 block text-sm text-base-content/70">
                                                Show NSFW variants while browsing media when they are available. NSFW media will always
                                                display when editing characters.
                                            </span>
                                        </span>
                                    </label>
                                </section>
                            </section>

                            <section
                                aria-labelledby="settings-tab-migration"
                                class="space-y-5"
                                data-settings-panel="migration"
                                hidden
                                id="settings-panel-migration"
                                role="tabpanel"
                            >
                                <div>
                                    <h2 class="text-2xl font-bold">Migration</h2>
                                </div>

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 class="text-xl font-bold">Migrate from Toyhou.se</h3>
                                            <p class="mt-1 text-sm text-base-content/70">
                                                Start a Toyhou.se profile import from a public profile URL.
                                            </p>
                                        </div>
                                        <a class="btn btn-secondary" href="/migrate">
                                            Open Migration
                                        </a>
                                    </div>
                                </div>
                            </section>

                            <section
                                aria-labelledby="settings-tab-profile"
                                class="space-y-5"
                                data-settings-panel="profile"
                                id="settings-panel-profile-social"
                                role="tabpanel"
                            >
                                <div>
                                    <h2 class="text-2xl font-bold">Social Links</h2>
                                </div>

                                <div class="grid gap-3 sm:grid-cols-2">
                                    {FIXED_SOCIAL_LINKS.map((link) => (
                                        <fieldset class="fieldset">
                                            <label class="fieldset-label" for={link.formName}>
                                                {link.label}
                                            </label>
                                            <label class="input input-bordered w-full">
                                                <SocialIcon platform={link.platform} />
                                                <input
                                                    data-social-label={link.label}
                                                    data-social-url
                                                    class="grow"
                                                    id={link.formName}
                                                    inputmode="url"
                                                    name={link.formName}
                                                    placeholder={link.placeholder}
                                                    type="text"
                                                    value={socialValues.fixed[link.platform]}
                                                />
                                            </label>
                                        </fieldset>
                                    ))}
                                </div>

                                <div class="rounded-box border border-base-300 bg-base-200 p-4">
                                    <h3 class="font-semibold">Custom Link</h3>
                                    <div class="mt-3 grid gap-3 sm:grid-cols-2">
                                        <fieldset class="fieldset">
                                            <label class="fieldset-label" for="customLinkLabel">
                                                Label
                                            </label>
                                            <input
                                                class="input input-bordered w-full"
                                                autocomplete="off"
                                                id="customLinkLabel"
                                                maxLength={40}
                                                name="customLinkLabel"
                                                placeholder="Website"
                                                type="text"
                                                value={socialValues.customLabel}
                                            />
                                        </fieldset>

                                        <fieldset class="fieldset">
                                            <label class="fieldset-label" for="customLinkUrl">
                                                URL
                                            </label>
                                            <label class="input input-bordered w-full">
                                                <SocialIcon platform="custom" />
                                                <input
                                                    class="grow"
                                                    autocomplete="off"
                                                    id="customLinkUrl"
                                                    inputmode="url"
                                                    name="customLinkUrl"
                                                    placeholder="https://example.com"
                                                    type="text"
                                                    value={socialValues.customUrl}
                                                />
                                            </label>
                                        </fieldset>
                                    </div>
                                </div>
                            </section>

                            <div class="space-y-4 border-t border-base-300 pt-6">
                                <div class="alert invisible min-h-12 py-2" data-settings-alert>
                                    <span data-settings-alert-message></span>
                                </div>

                                <div class="flex w-full flex-wrap justify-end gap-2">
                                    <a class="btn btn-ghost" href="/">
                                        Cancel
                                    </a>
                                    <button class="btn btn-primary" type="submit">
                                        Save Changes
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>

                <dialog class="modal" data-passkey-setup-modal>
                    <div class="modal-box">
                        <div data-passkey-setup-step="passkey">
                            <h3 class="text-xl font-bold">Create Passkey</h3>
                            <p class="mt-2 text-sm text-base-content/70">
                                This will create a passkey, then replace password sign-in with a recovery phrase.
                            </p>
                            <fieldset class="fieldset mt-4">
                                <label class="fieldset-label" for="modalPasskeyName">
                                    Passkey name
                                </label>
                                <input
                                    autocomplete="off"
                                    class="input input-bordered w-full"
                                    data-passkey-name
                                    id="modalPasskeyName"
                                    maxLength={40}
                                    placeholder="Laptop, phone, security key"
                                    type="text"
                                />
                            </fieldset>
                            <div class="modal-action">
                                {secureAccountRequired ? null : (
                                    <form method="dialog">
                                        <button class="btn btn-ghost" type="submit">
                                            Cancel
                                        </button>
                                    </form>
                                )}
                                <button class="btn btn-primary" data-passkey-setup-create-button type="button">
                                    Create Passkey
                                </button>
                            </div>
                        </div>

                        <div data-passkey-setup-step="recovery" hidden>
                            <h3 class="text-xl font-bold">Save Recovery Phrase</h3>
                            <p class="mt-2 text-sm text-base-content/70">
                                Save this phrase before continuing. It replaces password recovery for this account.
                            </p>
                            <div class="mt-4 rounded-box border border-base-300 bg-base-200 p-4">
                                <code class="block break-words text-lg font-bold" data-passkey-setup-phrase></code>
                            </div>
                            <div class="modal-action">
                                <button class="btn btn-primary" data-passkey-setup-saved-button type="button">
                                    Saved
                                </button>
                            </div>
                        </div>

                        <div data-passkey-setup-step="confirm" hidden>
                            <h3 class="text-xl font-bold">Confirm Recovery Phrase</h3>
                            <p class="mt-2 text-sm text-base-content/70">
                                Enter the phrase to confirm it is saved. Password sign-in will be removed after this step.
                            </p>
                            <fieldset class="fieldset mt-4">
                                <label class="fieldset-label" for="passkeySetupRecoveryConfirm">
                                    Recovery phrase
                                </label>
                                <input
                                    autocomplete="off"
                                    class="input input-bordered w-full"
                                    data-passkey-setup-confirm-input
                                    id="passkeySetupRecoveryConfirm"
                                    type="text"
                                />
                            </fieldset>
                            <div class="modal-action">
                                <button class="btn btn-primary" data-passkey-setup-confirm-button type="button">
                                    Confirm and Remove Password
                                </button>
                            </div>
                        </div>

                        <div data-passkey-setup-step="done" hidden>
                            <h3 class="text-xl font-bold">Account Secured</h3>
                            <p class="mt-2 text-sm text-base-content/70">
                                Your passkey is ready, your recovery phrase is confirmed, and password sign-in has been removed.
                            </p>
                            <div class="modal-action">
                                <button class="btn btn-primary" data-passkey-setup-done-button type="button">
                                    Done
                                </button>
                            </div>
                        </div>
                    </div>
                </dialog>

                <dialog class="modal" data-last-passkey-removed-modal>
                    <div class="modal-box">
                        <h3 class="text-xl font-bold">Keep A Sign-In Method</h3>
                        <p class="mt-2 text-sm text-base-content/70">Choose another way to access this account.</p>
                        <div class="modal-action">
                            <button class="btn btn-ghost" data-last-passkey-password-button type="button">
                                Set Password
                            </button>
                            <button class="btn btn-primary" data-last-passkey-create-button type="button">
                                Create Passkey
                            </button>
                        </div>
                    </div>
                </dialog>

                <dialog class="modal" data-recovery-modal>
                    <div class="modal-box">
                        <h3 class="text-xl font-bold">Recovery Phrase</h3>
                        <p class="mt-2 text-sm text-base-content/70">Save this phrase before continuing.</p>
                        <div class="mt-4 rounded-box border border-base-300 bg-base-200 p-4">
                            <code class="block break-words text-lg font-bold" data-recovery-phrase></code>
                        </div>

                        <div class="modal-action">
                            <form method="dialog">
                                <button class="btn btn-ghost" type="submit">
                                    Close
                                </button>
                            </form>
                            <button class="btn btn-primary" data-recovery-saved-button type="button">
                                Saved
                            </button>
                        </div>

                        <div class="mt-4" data-recovery-confirm-panel hidden>
                            <fieldset class="fieldset">
                                <label class="fieldset-label" for="recoveryPhraseConfirm">
                                    Enter recovery phrase
                                </label>
                                <input
                                    autocomplete="off"
                                    class="input input-bordered w-full"
                                    data-recovery-confirm-input
                                    id="recoveryPhraseConfirm"
                                    type="text"
                                />
                            </fieldset>
                            <div class="mt-3 flex justify-end">
                                <button class="btn btn-primary" data-recovery-confirm-button type="button">
                                    Confirm Phrase
                                </button>
                            </div>
                        </div>
                    </div>
                    <form class="modal-backdrop" method="dialog">
                        <button type="submit">close</button>
                    </form>
                </dialog>
            </main>

            <script src="/vendor/cropperjs/cropper.min.js"></script>
            <script src="/vendor/simplewebauthn/index.umd.min.js"></script>
            <UserSettingsPageScript userId={currentUser.id} />
        </BaseLayout>
    )
}
