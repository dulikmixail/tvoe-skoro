import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import type { MinuteRange, Question } from '@soon/shared';

type Boundary = 'minMinutes' | 'maxMinutes';
type RangeForm = FormGroup<{
  minMinutes: FormControl<number | null>;
  maxMinutes: FormControl<number | null>;
}>;
const RANGE_MOVE_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

@Component({
  selector: 'app-time-range-input',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'prepareKeyboardMove($event)' },
  templateUrl: './time-range-input.component.html',
  styleUrl: './time-range-input.component.css',
})
export class TimeRangeInputComponent {
  readonly question = input.required<Question>();
  readonly form = input.required<RangeForm>();
  readonly attempted = input(false);
  readonly error = input('');
  readonly disabled = input(false);
  /** The editor increments this when its draft changes; question changes cover silent resets. */
  readonly revision = input(0);
  protected readonly activeBoundary = signal<Boundary>('minMinutes');

  protected readonly values = computed(() => {
    this.revision();
    this.question();
    return this.form().getRawValue();
  });
  protected readonly locked = computed(() => {
    this.revision();
    return this.editsLocked();
  });
  protected readonly presets = computed<MinuteRange[]>(() =>
    [
      { minMinutes: 0, maxMinutes: 5 },
      { minMinutes: 5, maxMinutes: 15 },
      { minMinutes: 15, maxMinutes: 30 },
      { minMinutes: 30, maxMinutes: 60 },
    ].filter((range) => this.validNumber(range.minMinutes) && this.validNumber(range.maxMinutes)),
  );
  protected readonly canMakeExact = computed(() => this.validNumber(this.values().minMinutes));

  protected chooseRange(range: MinuteRange): void {
    if (this.editsLocked()) return;
    this.form().setValue(range);
    this.form().markAsDirty();
  }

  protected makeExact(): void {
    const minMinutes = this.form().controls.minMinutes.value;
    if (this.editsLocked() || !this.validNumber(minMinutes)) return;
    this.chooseRange({ minMinutes, maxMinutes: minMinutes });
  }

  protected isSelected(range: MinuteRange): boolean {
    const values = this.values();
    return values.minMinutes === range.minMinutes && values.maxMinutes === range.maxMinutes;
  }

  protected sliderValue(boundary: Boundary): number {
    const value = this.form().controls[boundary].value;
    if (this.validNumber(value)) return value;
    const question = this.question();
    return boundary === 'minMinutes' ? question.minMinutes : question.maxMinutes;
  }

  protected sliderLabel(boundary: Boundary): string {
    const value = this.form().controls[boundary].value;
    if (value === null) return 'Не выбрано';
    return this.validNumber(value) ? `${value} мин` : 'Проверь число';
  }

  protected sliderPercent(boundary: Boundary): number {
    const question = this.question();
    return (
      ((this.sliderValue(boundary) - question.minMinutes) /
        (question.maxMinutes - question.minMinutes)) *
      100
    );
  }

  protected hasSliderRange(): boolean {
    const { minMinutes, maxMinutes } = this.form().getRawValue();
    return this.validNumber(minMinutes) && this.validNumber(maxMinutes) && minMinutes <= maxMinutes;
  }

  protected sliderLimit(boundary: Boundary): number {
    const opposite =
      this.form().controls[boundary === 'minMinutes' ? 'maxMinutes' : 'minMinutes'].value;
    if (this.validNumber(opposite)) return opposite;
    return boundary === 'minMinutes' ? this.question().maxMinutes : this.question().minMinutes;
  }

  protected selectBoundary(boundary: Boundary, slider: HTMLInputElement): void {
    if (this.editsLocked()) return;
    this.activeBoundary.set(boundary);
    slider.focus({ preventScroll: true });
  }

  protected chooseOnTrack(
    event: MouseEvent,
    minSlider: HTMLInputElement,
    maxSlider: HTMLInputElement,
  ): void {
    if (this.editsLocked() || event.button !== 0) return;
    // Native thumb dragging already emits input. Only bare rail taps need a value.
    if (event.target instanceof HTMLInputElement) return;
    const track = event.currentTarget as HTMLElement;
    const bounds = track.getBoundingClientRect();
    const inset = Number.parseFloat(
      getComputedStyle(track).getPropertyValue('--range-thumb-radius'),
    );
    const width = bounds.width - inset * 2;
    if (!Number.isFinite(inset) || width <= 0) return;
    const question = this.question();
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left - inset) / width));
    const value =
      question.minMinutes +
      Math.round((ratio * (question.maxMinutes - question.minMinutes)) / question.step) *
        question.step;
    const minDistance = Math.abs(value - this.sliderValue('minMinutes'));
    const maxDistance = Math.abs(value - this.sliderValue('maxMinutes'));
    const boundary =
      minDistance === maxDistance
        ? this.activeBoundary()
        : minDistance < maxDistance
          ? 'minMinutes'
          : 'maxMinutes';
    this.selectBoundary(boundary, boundary === 'minMinutes' ? minSlider : maxSlider);
    this.setBoundary(boundary, value);
  }

  protected moveBoundary(boundary: Boundary, event: Event): void {
    if (this.editsLocked()) return;
    const slider = event.target as HTMLInputElement;
    this.activeBoundary.set(boundary);
    this.setBoundary(boundary, slider.valueAsNumber, slider);
  }

  private setBoundary(boundary: Boundary, value: number, slider?: HTMLInputElement): void {
    if (!this.validNumber(value)) return;
    // Form updates are synchronous; the parent's revision input can arrive on a later render.
    const opposite =
      this.form().controls[boundary === 'minMinutes' ? 'maxMinutes' : 'minMinutes'].value;
    if (this.validNumber(opposite)) {
      value = boundary === 'minMinutes' ? Math.min(value, opposite) : Math.max(value, opposite);
    }
    // Keep the native thumb at the clamped value even if the form value has not changed.
    if (slider && slider.valueAsNumber !== value) slider.value = String(value);
    const control = this.form().controls[boundary];
    if (control.value !== value) control.setValue(value);
    control.markAsDirty();
  }

  protected finishKeyboardMove(boundary: Boundary, event: KeyboardEvent): void {
    // A native input event already committed ordinary moves. Only an unchosen/invalid value
    // needs a fallback when Home/End leaves the native thumb at its existing endpoint.
    if (this.validNumber(this.form().controls[boundary].value)) return;
    if (RANGE_MOVE_KEYS.has(event.key)) this.moveBoundary(boundary, event);
  }

  protected prepareKeyboardMove(event: KeyboardEvent): void {
    if (!RANGE_MOVE_KEYS.has(event.key)) return;
    const slider = event.target;
    if (!(slider instanceof HTMLInputElement) || slider.type !== 'range') return;
    const boundary =
      slider.id === 'range-min-slider'
        ? 'minMinutes'
        : slider.id === 'range-max-slider'
          ? 'maxMinutes'
          : null;
    if (!boundary) return;
    if (this.editsLocked()) {
      event.preventDefault();
      return;
    }
    // A preset or number edit updates FormControl before Angular renders the range binding.
    // Start the browser's native keyboard step from that current value, not a stale thumb.
    const value = this.form().controls[boundary].value;
    if (this.validNumber(value) && slider.valueAsNumber !== value) slider.value = String(value);
  }

  private editsLocked(): boolean {
    return this.disabled() || this.form().disabled;
  }

  private validNumber(value: number | null): value is number {
    const question = this.question();
    return (
      value !== null &&
      Number.isInteger(value) &&
      value >= question.minMinutes &&
      value <= question.maxMinutes &&
      value % question.step === 0
    );
  }
}
