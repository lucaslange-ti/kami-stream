import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { installCodecPreference } from './lib/codec-pref'

installCodecPreference()

const app = mount(App, { target: document.getElementById('app')! })

export default app
